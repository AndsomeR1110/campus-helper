// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Course, Weekday } from "@/features/courses";

const listCoursesMock = vi.hoisted(() => vi.fn());

vi.mock("@/features/courses/server", () => ({
  listCourses: listCoursesMock,
}));

import { loadWeekView } from "./data";

function makeCourse(id: string, weekday: Weekday): Course {
  return {
    id,
    ownerId: "student-1",
    code: `CS-${weekday.slice(0, 3)}`,
    name: `${weekday} Lecture`,
    teacher: "Dr. Lin",
    weekday,
    startTime: "09:00",
    endTime: "10:30",
    location: "SB 201",
    firstWeek: 1,
    lastWeek: 16,
    weekParity: "ALL",
  };
}

describe("loadWeekView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps every Asia/Shanghai calendar date in week 1 to its exact weekday (no UTC -1 shift)", async () => {
    // Term starts Monday 2026-09-07 in Asia/Shanghai.
    const expected: Array<[Weekday, string]> = [
      ["MONDAY", "2026-09-07"],
      ["TUESDAY", "2026-09-08"],
      ["WEDNESDAY", "2026-09-09"],
      ["THURSDAY", "2026-09-10"],
      ["FRIDAY", "2026-09-11"],
      ["SATURDAY", "2026-09-12"],
      ["SUNDAY", "2026-09-13"],
    ];

    listCoursesMock.mockResolvedValueOnce(
      expected.map(([weekday], index) => makeCourse(`c-${index}`, weekday)),
    );

    const view = await loadWeekView("student-1", 1);

    expect(view.days.map((day) => [day.weekday, day.date])).toEqual(expected);
  });
});
