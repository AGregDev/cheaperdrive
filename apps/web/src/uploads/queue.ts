// The upload queue: plain TypeScript with no React, so it can be tested
// alone. React reads it through useSyncExternalStore (useUploads.ts).
//
// Files go one after another. Each file opens a session, sends its missing
// parts (up to three at a time, each retried with backoff), hashes the file
// in a Web Worker in parallel, then completes with the hash.

import {
  type ConflictPolicy,
  type CreateUploadRequest,
  type FileEntry,
  MAX_FILE_SIZE,
  MimeType,
  nameProblem,
  nameProblemMessages,
  type UploadSession,
} from "@cheaperdrive/api";
import { ApiError, type ApiClient, hasErrorCode } from "../api/client";
import {
  FILE_TOO_LARGE_MESSAGE,
  GENERIC_UPLOAD_MESSAGE,
  uploadErrorMessage,
} from "./messages";
import { missingParts } from "./parts";
import { abortError, sleep, untilAborted, withRetry } from "./retry";
import type { SendPart } from "./xhr";

/** Parts of one file sent at the same time. */
export const PART_CONCURRENCY = 3;

/** How many announcements the live region keeps. */
const MAX_ANNOUNCEMENTS = 20;

/** Where one file is in the queue. */
export type UploadItemStatus =
  | "waiting"
  | "uploading"
  | "finishing"
  | "done"
  | "skipped"
  | "cancelled"
  | "failed";

/** One file in the upload list, as the UI sees it. */
export interface UploadItem {
  /** A local id, unique in this page. */
  readonly id: string;
  /** The file's own name. */
  readonly name: string;
  /** The file size in bytes. */
  readonly size: number;
  /** The folder it goes to. */
  readonly folderId: string;
  readonly status: UploadItemStatus;
  /** Bytes the server has, or is receiving now. */
  readonly bytesSent: number;
  /** Why it failed, for people; null unless `status` is `failed`. */
  readonly error: string | null;
  /** The name the server gave it, when that differs from `name` (Keep both). */
  readonly savedAs: string | null;
  /**
   * Whether Cancel is offered. False once the request to complete the file
   * has been sent: the server may already have stored it, so cancelling
   * could no longer undo it.
   */
  readonly canCancel: boolean;
}

/** When a name conflict was found. */
export type ConflictStage = "start" | "complete";

/** A same-name question waiting for the person. */
export interface ConflictPrompt {
  /** The {@link UploadItem} that hit the conflict. */
  readonly itemId: string;
  /** The name that is taken. */
  readonly name: string;
  readonly stage: ConflictStage;
  /** Files of the same batch still waiting, which "apply to all" would cover. */
  readonly othersInBatch: number;
}

/** What the person chose for a name conflict. */
export type ConflictChoice = "rename" | "skip";

/** A message for the polite live region. */
export interface Announcement {
  /** Increases with every announcement. */
  readonly id: number;
  readonly text: string;
}

/** Everything the UI renders. A new object after every change. */
export interface UploadQueueSnapshot {
  readonly items: readonly UploadItem[];
  /** The open same-name question, or null. The queue waits while it is open. */
  readonly conflict: ConflictPrompt | null;
  /** Finished and failed files, oldest first. */
  readonly announcements: readonly Announcement[];
  /** True while a file is waiting, uploading or finishing. */
  readonly busy: boolean;
  /**
   * True while a failed file still holds an upload session on the server.
   * Its space stays reserved against the quota until the session expires.
   */
  readonly failedWithSession: boolean;
}

/** What the queue needs from the outside; tests pass fakes. */
export interface UploadQueueDeps {
  /** The JSON API. */
  api: Pick<
    ApiClient,
    "createUpload" | "getUpload" | "completeUpload" | "cancelUpload"
  >;
  /** Sends one part (XMLHttpRequest in the app). */
  sendPart: SendPart;
  /** BLAKE3 of the file in a Web Worker; aborting must stop it. */
  hash: (blob: Blob, options: { signal: AbortSignal }) => Promise<string>;
  /**
   * Called after each file is stored, to refresh the folder listing.
   * `file` is what the completion returned, or null when a retry found the
   * session already completed (its response had been lost), so the stored
   * entry is not known.
   */
  onFileUploaded?: (folderId: string, file: FileEntry | null) => void;
  /** Jitter source for retries; `Math.random` by default. */
  random?: () => number;
  /** Waits between retries; a `setTimeout` sleep by default. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** The queue's mutable record of one file. */
interface Job {
  id: string;
  file: File;
  folderId: string;
  batchId: number;
  status: UploadItemStatus;
  error: string | null;
  savedAs: string | null;
  /** The server session, once created. Kept after a failure, for Retry. */
  sessionId: string | null;
  /** `rename` once the person chose Keep both for this file. */
  policy: ConflictPolicy;
  /** The finished hash, kept so a retry does not hash again. */
  blake3: string | null;
  /**
   * True from sending the complete request until an answer shows that
   * nothing was stored. While true the file may be stored, so Cancel is
   * refused: its DELETE would fail and the file would stay.
   */
  completeSent: boolean;
  controller: AbortController | null;
  /** Bytes of fully stored parts. */
  storedBytes: number;
  /** Bytes sent so far of each part in flight. */
  inFlight: Map<number, number>;
}

/** An open conflict question and how to answer it. */
interface PendingConflict {
  prompt: ConflictPrompt;
  batchId: number;
  answer: (choice: ConflictChoice) => void;
}

/**
 * Whether a file is finished with: done, skipped or cancelled. A failed file
 * is not, since it can still be retried. {@link UploadQueue.clearFinished}
 * removes these.
 * @param status The file's status.
 * @returns True for `done`, `skipped` and `cancelled`.
 */
export function isFinished(status: UploadItemStatus): boolean {
  return status === "done" || status === "skipped" || status === "cancelled";
}

/**
 * Whether the person cancelled the job. A function, so TypeScript does not
 * narrow `job.status` across the awaits in between.
 * @param job The job.
 * @returns True once cancelled.
 */
function isCancelled(job: Job): boolean {
  return job.status === "cancelled";
}

/** Thrown inside a job to stop it with a message for people. */
class UploadFailure extends Error {}

/**
 * Whether a failed complete request shows that the server stored nothing: a
 * 4xx answer with an error code. `upload_not_active` does not count, since a
 * completed session answers with it too. Anything else (no answer, a 5xx, an
 * unreadable body) leaves it open.
 * @param error What the complete request threw.
 * @returns True when the file was certainly not stored.
 */
function provesNotStored(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code !== undefined &&
    error.code !== "upload_not_active" &&
    error.status >= 400 &&
    error.status <= 499
  );
}

/**
 * Checks that a session from the server belongs to the job: the same size
 * and the same folder. Parts are cut from the session's layout, so a
 * mismatch must stop the job before any part is sent.
 * @param job The job.
 * @param session The session the server returned for it.
 * @throws {UploadFailure} With the generic message on a mismatch.
 */
function checkSession(job: Job, session: UploadSession): void {
  if (session.size !== job.file.size || session.folderId !== job.folderId) {
    throw new UploadFailure(GENERIC_UPLOAD_MESSAGE);
  }
}

/**
 * The declared type of a file: `file.type` in lower case if it is a valid
 * {@link MimeType}, else undefined (the server then stores the default).
 * @param file The file.
 * @returns The type to send, or undefined.
 */
export function declaredMimeType(file: Blob): string | undefined {
  const type = file.type.toLowerCase();
  return MimeType.safeParse(type).success ? type : undefined;
}

/**
 * Uploads files one after another and keeps a snapshot for the UI.
 *
 * Subscribe with {@link UploadQueue.subscribe} and read
 * {@link UploadQueue.getSnapshot}; the pair fits `useSyncExternalStore`.
 */
export class UploadQueue {
  private readonly deps: UploadQueueDeps;
  private readonly jobs: Job[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly batchChoices = new Map<number, ConflictChoice>();
  private announcements: Announcement[] = [];
  private conflict: PendingConflict | null = null;
  private snapshot: UploadQueueSnapshot;
  private running = false;
  private nextId = 1;

  /** @param deps The API, the part sender and the hash function. */
  constructor(deps: UploadQueueDeps) {
    this.deps = deps;
    this.snapshot = this.buildSnapshot();
  }

  /**
   * Registers a change listener.
   * @param listener Called after every change.
   * @returns A function that removes the listener.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * The current state. The same object until the next change.
   * @returns The snapshot.
   */
  getSnapshot = (): UploadQueueSnapshot => this.snapshot;

  /**
   * Adds files to the end of the queue as one batch and starts uploading.
   * @param files The files, in the order to upload them.
   * @param folderId The folder they go to.
   */
  add(files: readonly File[], folderId: string): void {
    if (files.length === 0) return;
    const batchId = this.nextId++;
    for (const file of files) {
      this.jobs.push({
        id: `upload-${String(this.nextId++)}`,
        file,
        folderId,
        batchId,
        status: "waiting",
        error: null,
        savedAs: null,
        sessionId: null,
        policy: "fail",
        blake3: null,
        completeSent: false,
        controller: null,
        storedBytes: 0,
        inFlight: new Map(),
      });
    }
    this.emit();
    void this.pump();
  }

  /**
   * Cancels a file: aborts its requests and hashing, then deletes its
   * session on the server. Does nothing once the complete request has been
   * sent ({@link UploadItem.canCancel} is false): the server may have stored
   * the file already.
   * @param itemId The {@link UploadItem} id.
   * @returns A promise that settles after the DELETE.
   */
  async cancel(itemId: string): Promise<void> {
    const job = this.jobs.find((j) => j.id === itemId);
    if (
      job === undefined ||
      job.completeSent ||
      job.status === "done" ||
      job.status === "skipped" ||
      job.status === "cancelled"
    ) {
      return;
    }
    const sessionId = job.sessionId;
    job.status = "cancelled";
    job.error = null;
    job.sessionId = null;
    job.inFlight.clear();
    job.controller?.abort();
    this.emit();
    if (sessionId !== null) {
      await this.deleteSession(sessionId);
    }
  }

  /**
   * Tries a failed file again. It resumes its session: only the parts the
   * server lacks are sent.
   * @param itemId The {@link UploadItem} id.
   */
  retry(itemId: string): void {
    const job = this.jobs.find((j) => j.id === itemId);
    if (job?.status !== "failed") return;
    job.status = "waiting";
    job.error = null;
    this.emit();
    void this.pump();
  }

  /**
   * Answers the open same-name question.
   * @param choice `rename` (Keep both) or `skip`.
   * @param applyToAll Use the same answer for the rest of the batch.
   */
  resolveConflict(choice: ConflictChoice, applyToAll: boolean): void {
    const pending = this.conflict;
    if (pending === null) return;
    if (applyToAll) {
      this.batchChoices.set(pending.batchId, choice);
    }
    this.conflict = null;
    this.emit();
    pending.answer(choice);
  }

  /**
   * Removes the finished files from the list: done, skipped and cancelled
   * ({@link isFinished}). Failed files stay, so they can still be retried,
   * and so do files that are waiting, uploading or finishing. Announcements
   * are kept. Tells the listeners when something was removed.
   */
  clearFinished(): void {
    const kept = this.jobs.filter((job) => !isFinished(job.status));
    if (kept.length === this.jobs.length) return;
    this.jobs.splice(0, this.jobs.length, ...kept);
    this.emit();
  }

  /** Runs waiting jobs one at a time until none is left. */
  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const job = this.jobs.find((j) => j.status === "waiting");
        if (job === undefined) break;
        await this.run(job);
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Uploads one file from start (or resume) to finish.
   * @param job The job; its status is `waiting`.
   */
  private async run(job: Job): Promise<void> {
    const controller = new AbortController();
    const { signal } = controller;
    job.controller = controller;
    job.status = "uploading";
    this.emit();
    try {
      const problem = nameProblem(job.file.name);
      if (problem !== undefined) {
        throw new UploadFailure(nameProblemMessages[problem]);
      }
      if (job.file.size > MAX_FILE_SIZE) {
        throw new UploadFailure(FILE_TOO_LARGE_MESSAGE);
      }

      const session = await this.openSession(job, signal);
      if (session === null) return;
      job.sessionId = session.id;
      if (session.status === "completed") {
        // A retry after the complete response was lost: the file is stored.
        // The session keeps the name it started with; the completion may
        // have renamed the file only when it was sent with `rename`.
        this.markDone(
          job,
          job.policy === "fail" ? session.name : null,
          session.folderId,
          null,
        );
        return;
      }
      job.savedAs = session.name === job.file.name ? null : session.name;

      // Hash in parallel with the parts. A rejection is handled where it is
      // awaited; the no-op catch only stops an "unhandled" report meanwhile.
      const hashing =
        job.blake3 === null
          ? this.deps.hash(job.file, { signal })
          : Promise.resolve(job.blake3);
      hashing.catch(() => undefined);

      await this.sendParts(job, session, signal);
      job.status = "finishing";
      this.emit();
      job.blake3 = await hashing;

      const file = await this.complete(job, session, job.blake3, signal);
      if (file === null) return;
      this.markDone(job, file.name, file.folderId, file);
    } catch (error) {
      // Stop the other parts and the hashing.
      controller.abort();
      if (isCancelled(job)) return;
      job.status = "failed";
      job.error =
        error instanceof UploadFailure
          ? error.message
          : uploadErrorMessage(error);
      job.inFlight.clear();
      this.announce(`${job.file.name} failed: ${job.error}`);
    } finally {
      job.controller = null;
      this.emit();
    }
  }

  /**
   * Marks a job done once its file is stored, announces it and asks for the
   * folder listing to be refreshed.
   * @param job The job.
   * @param storedName The name the file was stored under, or null when it
   *   is not known (then no "Saved as" is shown).
   * @param folderId The folder the file is in.
   * @param file What the completion returned, or null when it was lost.
   */
  private markDone(
    job: Job,
    storedName: string | null,
    folderId: string,
    file: FileEntry | null,
  ): void {
    job.status = "done";
    job.sessionId = null;
    job.completeSent = false;
    job.savedAs =
      storedName === null || storedName === job.file.name ? null : storedName;
    job.storedBytes = job.file.size;
    job.inFlight.clear();
    this.announce(`${storedName ?? job.file.name} uploaded.`);
    this.deps.onFileUploaded?.(folderId, file);
  }

  /**
   * Resumes the job's session, or creates one. Asks about a name conflict.
   * @param job The job.
   * @param signal Aborts the requests.
   * @returns The active session; a `completed` one when a retry finds the
   *   file already stored; or null when the person chose Skip.
   * @throws {UploadFailure} When the session does not match the job.
   */
  private async openSession(
    job: Job,
    signal: AbortSignal,
  ): Promise<UploadSession | null> {
    if (job.sessionId !== null) {
      try {
        const session = await this.deps.api.getUpload(job.sessionId, signal);
        if (session.status === "active" || session.status === "completed") {
          checkSession(job, session);
          // Active: an earlier complete request, if any, stored nothing.
          if (session.status === "active") job.completeSent = false;
          return session;
        }
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      // The session is gone, cancelled or expired: start a new one.
      job.sessionId = null;
      job.storedBytes = 0;
      job.completeSent = false;
    }

    const request: CreateUploadRequest = {
      folderId: job.folderId,
      name: job.file.name,
      size: job.file.size,
      onConflict: job.policy,
    };
    const mimeType = declaredMimeType(job.file);
    if (mimeType !== undefined) request.mimeType = mimeType;

    for (;;) {
      try {
        const session = await this.createSession(job, request, signal);
        if (session.status !== "active") {
          throw new UploadFailure(GENERIC_UPLOAD_MESSAGE);
        }
        checkSession(job, session);
        return session;
      } catch (error) {
        if (!hasErrorCode(error, "name_conflict") || job.policy === "rename") {
          throw error;
        }
        const choice = await this.decide(job, "start", job.file.name, signal);
        if (choice === "skip") {
          job.status = "skipped";
          return null;
        }
        job.policy = "rename";
        request.onConflict = "rename";
      }
    }
  }

  /**
   * Sends `POST /api/uploads` for the job.
   *
   * The request itself is not aborted on Cancel: the server may already have
   * created the session, and an aborted fetch would lose its id, leaving the
   * session open and its quota reserved until it expires. Instead the job
   * stops waiting at once, and a session that arrives after Cancel is
   * cancelled with DELETE.
   * @param job The job.
   * @param request The create request.
   * @param signal The job's signal; aborting it rejects at once.
   * @returns The new session.
   */
  private createSession(
    job: Job,
    request: CreateUploadRequest,
    signal: AbortSignal,
  ): Promise<UploadSession> {
    const creating = this.deps.api
      .createUpload({ ...request })
      .then((session) => {
        if (isCancelled(job)) {
          void this.deleteSession(session.id);
        } else {
          job.sessionId = session.id;
        }
        return session;
      });
    // After Cancel nobody awaits `creating`; this stops an "unhandled" report.
    creating.catch(() => undefined);
    return untilAborted(creating, signal);
  }

  /**
   * Sends the parts the session lacks, {@link PART_CONCURRENCY} at a time.
   * @param job The job.
   * @param session Its active session.
   * @param signal Aborts every part.
   */
  private async sendParts(
    job: Job,
    session: UploadSession,
    signal: AbortSignal,
  ): Promise<void> {
    const parts = missingParts(session);
    const missingBytes = parts.reduce((n, p) => n + p.end - p.start, 0);
    job.storedBytes = session.size - missingBytes;
    job.inFlight.clear();
    this.emit();

    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const part = parts[next++];
        if (part === undefined) return;
        if (signal.aborted) throw abortError(signal);
        const body = job.file.slice(part.start, part.end);
        await withRetry(
          () => {
            job.inFlight.set(part.partNumber, 0);
            this.emit();
            return this.deps.sendPart(session.id, part.partNumber, body, {
              signal,
              onProgress: (loaded) => {
                if (isCancelled(job)) return;
                job.inFlight.set(part.partNumber, loaded);
                this.emit();
              },
            });
          },
          {
            signal,
            ...(this.deps.random === undefined
              ? {}
              : { random: this.deps.random }),
            wait: this.deps.wait ?? sleep,
          },
        );
        job.inFlight.delete(part.partNumber);
        job.storedBytes += part.end - part.start;
        this.emit();
      }
    };
    const workers: Promise<void>[] = [];
    for (let i = 0; i < Math.min(PART_CONCURRENCY, parts.length); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  }

  /**
   * Completes the session with the hash. Asks about a name conflict.
   *
   * The complete request is never aborted: once it is sent, the server may
   * store the file at any moment, and an aborted request would hide that.
   * So Cancel is refused from the moment it is sent ({@link Job.completeSent})
   * until an answer shows nothing was stored.
   * @param job The job.
   * @param session Its session.
   * @param blake3 The file's BLAKE3 hash.
   * @param signal Aborts waiting for a conflict answer, not the request.
   * @returns The stored file, or null when the person chose Skip.
   */
  private async complete(
    job: Job,
    session: UploadSession,
    blake3: string,
    signal: AbortSignal,
  ): Promise<FileEntry | null> {
    for (;;) {
      // The last moment Cancel can still win. No await separates this check
      // from sending, so Cancel either sees `completeSent` or stops it here.
      if (signal.aborted) throw abortError(signal);
      job.completeSent = true;
      this.emit();
      try {
        return await this.deps.api.completeUpload(session.id, {
          blake3,
          onConflict: job.policy,
        });
      } catch (error) {
        if (provesNotStored(error)) {
          job.completeSent = false;
          this.emit();
        }
        if (!hasErrorCode(error, "name_conflict") || job.policy === "rename") {
          throw error;
        }
        const choice = await this.decide(job, "complete", session.name, signal);
        if (choice === "skip") {
          job.status = "skipped";
          job.sessionId = null;
          job.inFlight.clear();
          this.emit();
          await this.deleteSession(session.id);
          return null;
        }
        job.policy = "rename";
      }
    }
  }

  /**
   * Gets the answer to a name conflict: the batch's stored answer, or the
   * person's, through the conflict dialog. The queue waits meanwhile.
   * @param job The job with the conflict.
   * @param stage Start or completion.
   * @param name The name that is taken.
   * @param signal Cancelling the job rejects the question.
   * @returns The choice.
   */
  private decide(
    job: Job,
    stage: ConflictStage,
    name: string,
    signal: AbortSignal,
  ): Promise<ConflictChoice> {
    const stored = this.batchChoices.get(job.batchId);
    if (stored !== undefined) return Promise.resolve(stored);
    return new Promise<ConflictChoice>((resolve, reject) => {
      const onAbort = (): void => {
        if (this.conflict?.prompt.itemId === job.id) {
          this.conflict = null;
          this.emit();
        }
        reject(abortError(signal));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.conflict = {
        prompt: {
          itemId: job.id,
          name,
          stage,
          othersInBatch: this.jobs.filter(
            (j) =>
              j !== job && j.batchId === job.batchId && j.status === "waiting",
          ).length,
        },
        batchId: job.batchId,
        answer: (choice) => {
          signal.removeEventListener("abort", onAbort);
          resolve(choice);
        },
      };
      this.emit();
    });
  }

  /**
   * Cancels a session on the server. Failures are ignored: the hourly job
   * expires abandoned sessions anyway.
   * @param sessionId The session.
   */
  private async deleteSession(sessionId: string): Promise<void> {
    try {
      await this.deps.api.cancelUpload(sessionId);
    } catch {
      // Ignored on purpose, see above.
    }
  }

  /**
   * Adds a message for the live region.
   * @param text What to announce.
   */
  private announce(text: string): void {
    const id = (this.announcements.at(-1)?.id ?? 0) + 1;
    this.announcements = [...this.announcements, { id, text }].slice(
      -MAX_ANNOUNCEMENTS,
    );
  }

  /** Publishes a new snapshot and tells the listeners. */
  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  /**
   * Builds the immutable view of the queue.
   * @returns A new snapshot.
   */
  private buildSnapshot(): UploadQueueSnapshot {
    const items = this.jobs.map((job): UploadItem => {
      let sent = job.storedBytes;
      for (const loaded of job.inFlight.values()) sent += loaded;
      return {
        id: job.id,
        name: job.file.name,
        size: job.file.size,
        folderId: job.folderId,
        status: job.status,
        bytesSent: Math.min(sent, job.file.size),
        error: job.error,
        savedAs: job.savedAs,
        canCancel:
          !job.completeSent &&
          (job.status === "waiting" ||
            job.status === "uploading" ||
            job.status === "finishing" ||
            job.status === "failed"),
      };
    });
    return {
      items,
      conflict: this.conflict?.prompt ?? null,
      announcements: this.announcements,
      busy: this.jobs.some(
        (j) =>
          j.status === "waiting" ||
          j.status === "uploading" ||
          j.status === "finishing",
      ),
      failedWithSession: this.jobs.some(
        (j) => j.status === "failed" && j.sessionId !== null,
      ),
    };
  }
}
