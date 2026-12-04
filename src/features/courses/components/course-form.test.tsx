import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Course } from "../types";
import { CourseForm } from "./course-form";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const BASE_COURSE: Course = {
  id: "course-1",
  ownerId: "u-1",
  code: "CS101",
  name: "Database Systems",
  teacher: "Dr. Wang",
  weekday: "TUESDAY",
  startTime: "10:00",
  endTime: "11:30",
  location: "SB 201",
  firstWeek: 1,
  lastWeek: 16,
  weekParity: "ALL",
};

describe("CourseForm reminder persistence", () => {
  it("defaults reminder to 15 minutes when creating a new course", () => {
    render(<CourseForm />);
    const select = screen.getByLabelText("Remind me") as HTMLSelectElement;
    expect(select.value).toBe("15");
  });

  it("preserves a saved reminder offset (e.g. 30 minutes) when editing a course", () => {
    render(<CourseForm course={{ ...BASE_COURSE, reminderOffsetMinutes: 30 }} />);
    const select = screen.getByLabelText("Remind me") as HTMLSelectElement;
    expect(select.value).toBe("30");
  });

  it("preserves reminder Off (null) when editing instead of resetting to 15 minutes", () => {
    render(<CourseForm course={{ ...BASE_COURSE, reminderOffsetMinutes: null }} />);
    const select = screen.getByLabelText("Remind me") as HTMLSelectElement;
    expect(select.value).toBe("off");
  });
});
