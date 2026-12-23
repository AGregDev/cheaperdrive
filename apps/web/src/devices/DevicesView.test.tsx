// @vitest-environment happy-dom
import { type Device, DEVICE_NAME_RULE, type Me } from "@cheaperdrive/api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ApiClient, createApiClient } from "../api/client";
import { unusedApi } from "../api/unusedApi";
import { AppServicesContext } from "../context";
import { UploadQueue } from "../uploads/queue";
import {
  deviceDetail,
  DevicesView,
  DISCONNECT_FAILED_MESSAGE,
  LOST_PC_GUIDE_URL,
  NO_DEVICES_MESSAGE,
  RENAME_DEVICE_FAILED_MESSAGE,
} from "./DevicesView";

const laptop: Device = {
  id: "01938a6e-7a00-7000-8000-000000000010",
  name: "Laptop",
  createdAt: 1_800_000_000_000,
  lastSeenAt: 1_800_100_000_000,
};
const me: Me = {
  user: {
    id: "01938a6e-7a00-7000-8000-000000000001",
    email: "alice@example.com",
    displayName: "Alice",
    role: "member",
  },
  homeFolder: { id: "01938a6e-7a00-7000-8000-000000000003", name: "alice" },
};
const offline = new ApiError(0, { failure: "network" });

afterEach(cleanup);

function setup() {
  const api = {
    ...unusedApi,
    listDevices: vi.fn<ApiClient["listDevices"]>(() =>
      Promise.resolve({ devices: [laptop] }),
    ),
    renameDevice: vi.fn<ApiClient["renameDevice"]>(() =>
      Promise.resolve(laptop),
    ),
    disconnectDevice: vi.fn<ApiClient["disconnectDevice"]>(() =>
      Promise.resolve(),
    ),
  } satisfies ApiClient;
  const uploads = new UploadQueue({
    api,
    hash: () => new Promise<string>(() => undefined),
    sendPart: () => new Promise(() => undefined),
  });
  const user = userEvent.setup();
  const show = (): void => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AppServicesContext
          value={{ me, api, uploads, focusFirstHeading: false }}
        >
          <DevicesView />
        </AppServicesContext>
      </QueryClientProvider>,
    );
  };
  return { api, user, show };
}

describe("DevicesView", () => {
  it("lists the PCs with when they were last seen", async () => {
    const { show } = setup();
    show();
    expect(await screen.findByText("Laptop", { selector: "p" })).toBeDefined();
    expect(screen.getByText(deviceDetail(laptop))).toBeDefined();
    expect(deviceDetail(laptop)).toMatch(
      /^Connected .+\. Last seen around .+\.$/u,
    );
  });

  it("says when there are none, and how to connect one", async () => {
    const { api, show } = setup();
    api.listDevices.mockResolvedValue({ devices: [] });
    show();
    expect(await screen.findByText(NO_DEVICES_MESSAGE)).toBeDefined();
    expect(
      screen.getByRole("link", { name: "How to connect a PC" }),
    ).toBeDefined();
  });

  it("offers to try again when the list did not load", async () => {
    const { api, user, show } = setup();
    api.listDevices.mockRejectedValueOnce(
      new ApiError(403, { code: "forbidden", serverMessage: "No." }),
    );
    show();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Laptop", { selector: "p" })).toBeDefined();
  });

  it("disconnects a PC after asking, and explains a lost one", async () => {
    const { api, user, show } = setup();
    show();
    await user.click(
      await screen.findByRole("button", { name: "Disconnect Laptop" }),
    );
    const box = await screen.findByRole("alertdialog", {
      name: "Disconnect Laptop?",
    });
    expect(
      within(box)
        .getByRole("link", { name: "What to do about a lost PC" })
        .getAttribute("href"),
    ).toBe(LOST_PC_GUIDE_URL);
    expect(api.disconnectDevice).not.toHaveBeenCalled();
    api.listDevices.mockResolvedValue({ devices: [] });
    await user.click(within(box).getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("Laptop is disconnected.")).toBeDefined();
    expect(await screen.findByText(NO_DEVICES_MESSAGE)).toBeDefined();
    expect(api.disconnectDevice).toHaveBeenCalledExactlyOnceWith(laptop.id);
  });

  it("counts a PC that is gone already as disconnected", async () => {
    const { api, user, show } = setup();
    api.disconnectDevice.mockRejectedValue(
      new ApiError(404, { code: "not_found", serverMessage: "Not found." }),
    );
    show();
    await user.click(
      await screen.findByRole("button", { name: "Disconnect Laptop" }),
    );
    const box = await screen.findByRole("alertdialog");
    api.listDevices.mockResolvedValue({ devices: [] });
    await user.click(within(box).getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("Laptop is disconnected.")).toBeDefined();
    expect(await screen.findByText(NO_DEVICES_MESSAGE)).toBeDefined();
  });

  it("says that a PC may still have access when disconnecting failed", async () => {
    const { api, user, show } = setup();
    api.disconnectDevice.mockRejectedValue(offline);
    show();
    await user.click(
      await screen.findByRole("button", { name: "Disconnect Laptop" }),
    );
    const box = await screen.findByRole("alertdialog");
    await user.click(within(box).getByRole("button", { name: "Disconnect" }));
    expect((await within(box).findByRole("alert")).textContent).toBe(
      DISCONNECT_FAILED_MESSAGE,
    );
  });

  it("renames a PC by a PC's own name rules", async () => {
    const { api, user, show } = setup();
    show();
    await user.click(
      await screen.findByRole("button", { name: "Rename Laptop" }),
    );
    const box = await screen.findByRole("dialog", { name: "Rename Laptop" });
    const field = within(box).getByRole("textbox", { name: "New name" });
    await user.clear(field);
    await user.type(field, "a".repeat(61));
    await user.click(within(box).getByRole("button", { name: "Rename" }));
    expect(await within(box).findByText(DEVICE_NAME_RULE)).toBeDefined();
    expect(api.renameDevice).not.toHaveBeenCalled();

    // A slash is fine here, unlike in a file's name.
    await user.clear(field);
    await user.type(field, "Work/home");
    api.renameDevice.mockRejectedValueOnce(offline);
    await user.click(within(box).getByRole("button", { name: "Rename" }));
    expect(
      await within(box).findByText(RENAME_DEVICE_FAILED_MESSAGE),
    ).toBeDefined();
    api.listDevices.mockResolvedValue({
      devices: [{ ...laptop, name: "Work/home" }],
    });
    await user.click(within(box).getByRole("button", { name: "Rename" }));
    expect(
      await screen.findByText("Work/home", { selector: "p" }),
    ).toBeDefined();
    expect(api.renameDevice).toHaveBeenLastCalledWith(laptop.id, {
      name: "Work/home",
    });
  });
});

describe("the API client's PC calls", () => {
  it("uses the PC routes", async () => {
    const calls: (string | undefined)[] = [];
    const api = createApiClient((url, init) => {
      calls.push(`${init.method ?? "GET"} ${url}`);
      if (init.method === "DELETE") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        Response.json(init.method === "PATCH" ? laptop : { devices: [laptop] }),
      );
    });
    await api.listDevices();
    await api.renameDevice(laptop.id, { name: "Den" });
    await api.disconnectDevice(laptop.id);
    expect(calls).toEqual([
      "GET /api/devices",
      `PATCH /api/devices/${laptop.id}`,
      `DELETE /api/devices/${laptop.id}`,
    ]);
  });
});
