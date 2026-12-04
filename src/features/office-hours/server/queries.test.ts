// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  teacherProfile: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

import { getTeacherDetail, listTeachers } from "./queries";

describe("office-hours open-slot counts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters out slots with CONFIRMED or COMPLETED bookings in listTeachers()", async () => {
    prismaMock.teacherProfile.findMany.mockResolvedValueOnce([
      {
        id: "t-1",
        displayName: "Prof. Lin",
        department: "CS",
        office: "SD 401",
        keywords: ["cs"],
        slots: [{ id: "slot-open" }],
      },
    ]);

    const teachers = await listTeachers({});

    expect(prismaMock.teacherProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          slots: expect.objectContaining({
            where: expect.objectContaining({
              status: "OPEN",
              bookings: { none: { status: { in: ["CONFIRMED", "COMPLETED"] } } },
            }),
          }),
        }),
      }),
    );
    expect(teachers[0]?.openSlotCount).toBe(1);
  });

  it("excludes slots booked by other students or self from getTeacherDetail() openSlotCount", async () => {
    const future = (hours: number) => new Date(Date.now() + hours * 3_600_000);
    prismaMock.teacherProfile.findUnique.mockResolvedValueOnce({
      id: "t-1",
      displayName: "Prof. Lin",
      department: "CS",
      office: "SD 401",
      keywords: ["cs"],
      slots: [
        {
          id: "slot-free",
          startsAt: future(2),
          endsAt: future(3),
          status: "OPEN",
          location: "SD 401",
          note: null,
          bookings: [],
        },
        {
          id: "slot-taken-other",
          startsAt: future(4),
          endsAt: future(5),
          status: "OPEN",
          location: "SD 401",
          note: null,
          bookings: [{ studentId: "student-other" }],
        },
        {
          id: "slot-taken-me",
          startsAt: future(6),
          endsAt: future(7),
          status: "OPEN",
          location: "SD 401",
          note: null,
          bookings: [{ studentId: "student-me" }],
        },
        {
          id: "slot-cancelled",
          startsAt: future(8),
          endsAt: future(9),
          status: "CANCELLED",
          location: "SD 401",
          note: null,
          bookings: [],
        },
      ],
    });

    const detail = await getTeacherDetail("t-1", "student-me");

    expect(detail?.teacher.openSlotCount).toBe(1);
    expect(detail?.slots.find((s) => s.id === "slot-taken-other")?.bookingCount).toBe(1);
    expect(detail?.slots.find((s) => s.id === "slot-taken-other")?.bookedByMe).toBe(false);
  });
});
