import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { RegisterForm } from "./register-form";

describe("RegisterForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("clears the password on submit and redirects to /home on success (AUTH-AC-01)", async () => {
    let finish!: (response: unknown) => void;
    const fetcher = vi.fn().mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    vi.stubGlobal("fetch", fetcher);

    const { container } = render(<RegisterForm />);
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Mia Chen" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "mia@student.example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Secret123!" } });
    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/auth/register",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          name: "Mia Chen",
          email: "mia@student.example.edu",
          password: "Secret123!",
        }),
      }),
    );

    finish({
      ok: true,
      json: async () => ({
        data: { id: "u-1", email: "mia@student.example.edu", name: "Mia Chen", role: "STUDENT" },
      }),
    });

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/home"));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
