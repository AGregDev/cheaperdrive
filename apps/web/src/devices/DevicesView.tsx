// The PCs a person has connected, each with a new name or a way out.

import { type Device, DEVICE_NAME_RULE, DeviceName } from "@cheaperdrive/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { type JSX, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { useAppServices } from "../context";
import { NameForm } from "../folders/NameForm";
import { folderPath } from "../folders/paths";
import { retryListing } from "../folders/queries";
import { formatDateTime } from "../format";
import { useRouteFocus } from "../routeFocus";
import { DEVICES_PATH } from "../settings/paths";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { FolderTabs } from "../ui/FolderTabs";
import { Icon } from "../ui/Icon";
import { Link } from "../ui/Link";
import { Sheet } from "../ui/Sheet";
import "../folders/FolderView.css";
import "../shares/SharedLinksView.css";
import "../trash/TrashView.css";

/** The page's heading. */
export const DEVICES_HEADING = "PCs";
/** The guide to connecting a PC. */
export const DEVICES_GUIDE_URL =
  "https://github.com/AGregDev/cheaperdrive/blob/main/docs/setup/pc.md";
/** The part of the guide for a PC that is lost or stolen. */
export const LOST_PC_GUIDE_URL = `${DEVICES_GUIDE_URL}#a-pc-is-lost-or-stolen`;
/** Shown when there are no PCs. */
export const NO_DEVICES_MESSAGE = "No PC is connected.";
/** Shown when a PC could not get its new name. */
export const RENAME_DEVICE_FAILED_MESSAGE =
  "The name could not be changed. Try again.";
/** Shown when a PC could not be disconnected. */
export const DISCONNECT_FAILED_MESSAGE =
  "The PC could not be disconnected and may still have access. Try again.";

const DEVICES_QUERY_KEY = ["devices"] as const;

/** `/settings/pcs`. */
export function DevicesView(): JSX.Element {
  const { me } = useAppServices();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useRouteFocus("settings:pcs", DEVICES_HEADING, headingRef);
  return (
    <>
      <FolderTabs
        path={[
          {
            id: me.homeFolder.id,
            name: me.homeFolder.name,
            href: folderPath(me.homeFolder.id),
          },
          { id: "settings-pcs", name: DEVICES_HEADING, href: DEVICES_PATH },
        ]}
      />
      <Sheet className="shared-links">
        <div className="folder-view__head">
          <h1 ref={headingRef} tabIndex={-1} className="folder-view__title">
            {DEVICES_HEADING}
          </h1>
        </div>
        <Devices
          onFocusLost={() => {
            headingRef.current?.focus();
          }}
        />
      </Sheet>
    </>
  );
}

/** The list, or why there is none. */
function Devices({ onFocusLost }: { onFocusLost: () => void }): JSX.Element {
  const { api } = useAppServices();
  const queryClient = useQueryClient();
  const [renaming, setRenaming] = useState<Device | null>(null);
  const [disconnecting, setDisconnecting] = useState<Device | null>(null);
  const [message, setMessage] = useState("");
  const devices = useQuery({
    queryKey: DEVICES_QUERY_KEY,
    queryFn: ({ signal }) => api.listDevices(signal),
    retry: retryListing,
  });
  const disconnect = useMutation({
    mutationFn: async (device: Device) => {
      try {
        await api.disconnectDevice(device.id);
      } catch (error) {
        // Disconnected already, for example on the PC itself.
        if (!(error instanceof ApiError && error.code === "not_found")) {
          throw error;
        }
      }
      await queryClient.invalidateQueries({ queryKey: DEVICES_QUERY_KEY });
    },
    onSuccess: (_, device) => {
      setDisconnecting(null);
      setMessage(`${device.name} is disconnected.`);
    },
  });

  if (devices.data === undefined) {
    return (
      <div className="shared-links__body">
        {devices.isError ? (
          <>
            <p role="alert">The PCs could not be loaded.</p>
            <div>
              <Button
                isPending={devices.isFetching}
                onPress={() => {
                  void devices.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          </>
        ) : (
          <p role="status">Loading the PCs…</p>
        )}
      </div>
    );
  }
  const list = devices.data.devices;
  return (
    <div className="shared-links__body">
      <p>
        A connected PC can use your files through the cheaperdrive program.{" "}
        <Link variant="inline" href={DEVICES_GUIDE_URL}>
          How to connect a PC
        </Link>
      </p>
      <p role="status" className="shared-links__status">
        {message}
      </p>
      {list.length === 0 ? (
        <p>{NO_DEVICES_MESSAGE}</p>
      ) : (
        <ul className="shared-links__list">
          {list.map((device) => (
            <li key={device.id} className="shared-links__item trash-item">
              <Icon icon={Monitor} />
              <div className="shared-links__text">
                <p className="shared-links__name">{device.name}</p>
                <p className="shared-links__detail">{deviceDetail(device)}</p>
              </div>
              <div className="trash-item__actions">
                <Button
                  size="small"
                  onPress={() => {
                    setMessage("");
                    setRenaming(device);
                  }}
                >
                  Rename
                  <span className="cd-visually-hidden">{` ${device.name}`}</span>
                </Button>
                <Button
                  size="small"
                  onPress={() => {
                    disconnect.reset();
                    setMessage("");
                    setDisconnecting(device);
                  }}
                >
                  Disconnect
                  <span className="cd-visually-hidden">{` ${device.name}`}</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        title={`Rename ${renaming?.name ?? ""}`}
        onFocusLost={onFocusLost}
        isOpen={renaming !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRenaming(null);
        }}
      >
        {({ close }) =>
          renaming !== null && (
            <NameForm
              label="New name"
              initialName={renaming.name}
              selectedLength={renaming.name.length}
              submitLabel="Rename"
              failedMessage={RENAME_DEVICE_FAILED_MESSAGE}
              problemWith={deviceNameProblem}
              save={async (name) => {
                await api.renameDevice(renaming.id, { name });
                await queryClient.invalidateQueries({
                  queryKey: DEVICES_QUERY_KEY,
                });
              }}
              onDone={close}
            />
          )
        }
      </Dialog>
      <Dialog
        role="alertdialog"
        title={`Disconnect ${disconnecting?.name ?? ""}?`}
        onFocusLost={onFocusLost}
        isDismissable={false}
        isKeyboardDismissable
        isOpen={disconnecting !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDisconnecting(null);
        }}
        actions={({ close }) => (
          <>
            <Button onPress={close}>Cancel</Button>
            <Button
              variant="danger"
              isPending={disconnect.isPending}
              onPress={() => {
                if (disconnecting !== null) disconnect.mutate(disconnecting);
              }}
            >
              Disconnect
            </Button>
          </>
        )}
      >
        <p>
          The cheaperdrive program on this PC stops working at once. Your files
          stay where they are, and you can connect the PC again.
        </p>
        <p>
          If the PC is lost or stolen, this is not enough. The family owner also
          has to end your sign-in in Cloudflare.{" "}
          <Link variant="inline" href={LOST_PC_GUIDE_URL}>
            What to do about a lost PC
          </Link>
        </p>
        {disconnect.isError && <p role="alert">{DISCONNECT_FAILED_MESSAGE}</p>}
      </Dialog>
    </div>
  );
}

/**
 * The line under a PC's name.
 * @param device The PC.
 * @returns For example "Connected Jan 1, 2027, 9:30 AM. Last seen around …".
 */
export function deviceDetail(device: Device): string {
  return `Connected ${formatDateTime(device.createdAt)}. Last seen around ${formatDateTime(device.lastSeenAt)}.`;
}

function deviceNameProblem(name: string): string | undefined {
  return DeviceName.safeParse(name).success ? undefined : DEVICE_NAME_RULE;
}
