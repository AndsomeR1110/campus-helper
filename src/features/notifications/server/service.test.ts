// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const repoMock = vi.hoisted(() => ({
  countUnread: vi.fn(),
  findCoursesWithReminder: vi.fn(),
  findNotifications: vi.fn(),
  insertReminders: vi.fn(),
  markAllRead: vi.fn(),
  markRead: vi.fn(),
}));

const dispatchPushMock = vi.hoisted(() => vi.fn());

vi.mock("./repository", () => repoMock);
vi.mock("./push", () => ({ dispatchPush: dispatchPushMock }));

import { runReminderScan } from "./service";

const SAMPLE_COURSE = {
  id: "course-1",
  ownerId: "student-1",
  code: "CS101",
  name: "Database Systems",
  location: "SB 201",
  weekday: "MONDAY",
  startTime: "09:00",
  endTime: "10:30",
  firstWeek: 1,
  lastWeek: 16,
  weekParity: "ALL",
  offsetMinutes: 15,
};

describe("runReminderScan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    repoMock.findCoursesWithReminder.mockResolvedValue([SAMPLE_COURSE]);
    dispatchPushMock.mockResolvedValue([]);
  });

  it("only dispatches push for users who actually received newly inserted notifications", async () => {
    // Term starts Monday 2026-09-07; class starts 09:00+08:00 (01:00Z).
    const now = new Date("2026-09-07T00:50:00.000Z"); // 10 min before 09:00+08:00
    repoMock.insertReminders.mockResolvedValueOnce(["student-1"]);

    const first = await runReminderScan(now);
    expect(first).toEqual({ scanned: 1, created: 1 });
    expect(dispatchPushMock).toHaveBeenCalledTimes(1);
    expect(dispatchPushMock).toHaveBeenCalledWith(["student-1"], now);

    // Second scan 1 minute later: dedupeKey skips inserts -> no push spam.
    dispatchPushMock.mockClear();
    repoMock.insertReminders.mockResolvedValueOnce([]);
    const second = await runReminderScan(new Date("2026-09-07T00:51:00.000Z"));
    expect(second).toEqual({ scanned: 1, created: 0 });
    expect(dispatchPushMock).not.toHaveBeenCalled();
  });

  it("still notifies within the 5-minute grace window after class start (CR-AC-05)", async () => {
    // 3 minutes after 09:00+08:00 (01:00Z), inside REMINDER_GRACE_MINUTES = 5.
    const lateNow = new Date("2026-09-07T01:03:00.000Z");
    repoMock.insertReminders.mockResolvedValueOnce(["student-1"]);

    const result = await runReminderScan(lateNow);

    expect(result).toEqual({ scanned: 1, created: 1 });
    expect(repoMock.insertReminders).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          userId: "student-1",
          title: "CS101 starts in 15 minutes",
        }),
      ]),
    );
    expect(dispatchPushMock).toHaveBeenCalledWith(["student-1"], lateNow);
  });

  it("does not notify after the 5-minute grace window expires", async () => {
    const tooLate = new Date("2026-09-07T01:06:00.000Z");
    repoMock.insertReminders.mockResolvedValueOnce([]);

    const result = await runReminderScan(tooLate);

    expect(result).toEqual({ scanned: 0, created: 0 });
    expect(dispatchPushMock).not.toHaveBeenCalled();
  });
});
