// @vitest-environment node
import { describe, expect, it } from "vitest";
import { toCourse } from "./repository";

const BASE_ROW = {
  id: "c1",
  ownerId: "u1",
  code: "CS101",
  name: "Database Systems",
  teacher: "Dr. Wang",
  weekday: "MONDAY" as const,
  startTime: "09:00",
  endTime: "10:30",
  location: "SB 201",
  firstWeek: 1,
  lastWeek: 16,
  weekParity: "ALL" as const,
  createdAt: new Date("2026-09-01T00:00:00.000Z"),
  updatedAt: new Date("2026-09-01T00:00:00.000Z"),
};

describe("toCourse", () => {
  it("preserves enabled reminderRule offsetMinutes", () => {
    const course = toCourse({
      ...BASE_ROW,
      reminderRule: {
        id: "r1",
        courseId: "c1",
        offsetMinutes: 30,
        enabled: true,
        createdAt: BASE_ROW.createdAt,
        updatedAt: BASE_ROW.updatedAt,
      },
    });
    expect(course.reminderOffsetMinutes).toBe(30);
  });

  it("maps missing or disabled reminderRule to null", () => {
    expect(toCourse({ ...BASE_ROW, reminderRule: null }).reminderOffsetMinutes).toBeNull();
    expect(
      toCourse({
        ...BASE_ROW,
        reminderRule: {
          id: "r2",
          courseId: "c1",
          offsetMinutes: 60,
          enabled: false,
          createdAt: BASE_ROW.createdAt,
          updatedAt: BASE_ROW.updatedAt,
        },
      }).reminderOffsetMinutes,
    ).toBeNull();
  });
});
