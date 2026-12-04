/**
 * @vitest-environment jsdom
 */
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPanel } from "../src/components/admin/panel/AdminPanel";

afterEach(() => {
  cleanup();
});

function deferred() {
  let resolve: () => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("admin panel sign out button", () => {
  it("uses a red button and starts one sign-out request", async () => {
    const signOut = deferred();
    const onSignOut = vi.fn(() => signOut.promise);
    render(<AdminPanel health="unconfigured" onSignOut={onSignOut} />);

    const button = screen.getByRole("button", { name: "Sign out" });
    expect(button.className).toContain("bg-error");
    expect(button.className).toContain("text-white");
    expect(button.className).toContain("hover:bg-[#991b1b]");
    expect(button.className).toContain("focus-visible:outline");

    fireEvent.click(button);
    fireEvent.click(button);

    expect(onSignOut).toHaveBeenCalledTimes(1);
    const pending = screen.getByRole("button", { name: "Signing out..." });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(pending.querySelector("[aria-hidden='true']")).not.toBeNull();

    signOut.resolve();
    await waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Signing out..." })).toBeDisabled();
  });

  it("shows an error and allows one retry when sign-out fails", async () => {
    const onSignOut = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(undefined);
    render(<AdminPanel health="unconfigured" onSignOut={onSignOut} />);

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Sign out could not be completed. Try again.");
    const retry = screen.getByRole("button", { name: "Sign out" });
    expect(retry).toBeEnabled();
    expect(retry).toHaveAttribute("aria-describedby", alert.id);

    fireEvent.click(retry);
    expect(onSignOut).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Signing out..." })).toBeDisabled();
  });
});
