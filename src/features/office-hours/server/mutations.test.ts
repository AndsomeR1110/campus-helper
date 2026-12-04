// @vitest-environment node
import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { cancelBooking, updateSlotStatus } from "./mutations";

function makePrismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError(`Prisma ${code}`, {
    code,
    clientVersion: "6.19.3",
  });
}

function makeFakeDb(tx: Record<string, unknown>): PrismaClient {
  return {
    $transaction: vi.fn(async (fn: (client: unknown) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaClient;
}

describe("office-hours mutations lifecycle guards", () => {
  it("rejects reopening a past slot with SLOT_ALREADY_STARTED", async () => {
    const past = new Date(Date.now() - 60_000);
    const updateMock = vi.fn();
    const tx = {
      $queryRaw: vi.fn(async () => []),
      officeSlot: {
        findUnique: vi.fn(async () => ({
          id: "slot-1",
          status: "CANCELLED",
          startsAt: past,
          teacher: { userId: "teacher-1", displayName: "Prof. Lin" },
        })),
        update: updateMock,
      },
    };

    await expect(
      updateSlotStatus({ userId: "teacher-1", slotId: "slot-1", status: "OPEN" }, makeFakeDb(tx)),
    ).rejects.toMatchObject({ code: "SLOT_ALREADY_STARTED" });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("maps P2002 when reopening a slot colliding with an open slot at the same start time", async () => {
    const future = new Date(Date.now() + 3_600_000);
    const tx = {
      $queryRaw: vi.fn(async () => []),
      officeSlot: {
        findUnique: vi.fn(async () => ({
          id: "slot-1",
          status: "CANCELLED",
          startsAt: future,
          teacher: { userId: "teacher-1", displayName: "Prof. Lin" },
        })),
        update: vi.fn(async () => {
          throw makePrismaError("P2002");
        }),
      },
    };

    await expect(
      updateSlotStatus({ userId: "teacher-1", slotId: "slot-1", status: "OPEN" }, makeFakeDb(tx)),
    ).rejects.toMatchObject({ code: "SLOT_ALREADY_BOOKED" });
  });

  it("locks the slot and guards status='CONFIRMED' when cancelling a booking", async () => {
    const future = new Date(Date.now() + 3_600_000);
    const queryRaw = vi.fn(async () => []);
    const update = vi.fn(async () => ({
      id: "b-1",
      status: "CANCELLED",
      cancelledAt: new Date(),
    }));
    const findUnique = vi
      .fn()
      .mockResolvedValueOnce({ id: "b-1", studentId: "s-1", slotId: "slot-1" })
      .mockResolvedValueOnce({
        id: "b-1",
        status: "CONFIRMED",
        studentId: "s-1",
        slot: { startsAt: future },
      });

    const result = await cancelBooking(
      { bookingId: "b-1", studentId: "s-1" },
      makeFakeDb({ $queryRaw: queryRaw, officeBooking: { findUnique, update } }),
    );

    expect(result.status).toBe("CANCELLED");
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "b-1", status: "CONFIRMED" },
      }),
    );
  });

  it("maps P2025 during cancelBooking update to BOOKING_NOT_CANCELLABLE", async () => {
    const future = new Date(Date.now() + 3_600_000);
    const tx = {
      $queryRaw: vi.fn(async () => []),
      officeBooking: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ id: "b-1", studentId: "s-1", slotId: "slot-1" })
          .mockResolvedValueOnce({
            id: "b-1",
            status: "CONFIRMED",
            studentId: "s-1",
            slot: { startsAt: future },
          }),
        update: vi.fn(async () => {
          throw makePrismaError("P2025");
        }),
      },
    };

    await expect(
      cancelBooking({ bookingId: "b-1", studentId: "s-1" }, makeFakeDb(tx)),
    ).rejects.toMatchObject({ code: "BOOKING_NOT_CANCELLABLE" });
  });
});
