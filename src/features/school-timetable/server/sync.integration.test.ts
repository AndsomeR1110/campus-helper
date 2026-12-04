// @vitest-environment node
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
import { readSchoolSync, saveSchoolSync, listSchoolCourses } from "./index";

// Explicit opt-in to an isolated, migrated test database. Never uses DATABASE_URL.
const url = process.env.TEST_DATABASE_URL;
const ownerId = "auto-test-" + randomUUID(),
  otherId = "auto-test-" + randomUUID();
const activity = {
  identity: "fictional-activity",
  moduleId: "TST123TC",
  name: "TST123TC-Lecture",
  staff: "Fictional Teacher",
  location: "Demo Room",
  scheduledDay: "0",
  startTime: "2000-01-01T02:00:00Z",
  endTime: "2000-01-01T04:00:00Z",
  weekPattern: "1-3,5,7",
};
const payload = { term: "2026/27 S1", activities: [activity] };
describe.skipIf(!url)("AUTO-04 PostgreSQL snapshot isolation", () => {
  const db = new PrismaClient({ datasourceUrl: url });
  beforeAll(async () => {
    await db.user.createMany({
      data: [ownerId, otherId].map((id) => ({
        id,
        email: id + "@example.test",
        name: "Automatic sync fixture",
        passwordHash: "not-a-login-hash",
        role: "STUDENT",
      })),
    });
    await db.course.create({
      data: {
        ownerId,
        code: "MAN900",
        name: "Manual fixture",
        weekday: "MONDAY",
        startTime: "09:00",
        endTime: "10:00",
        firstWeek: 1,
        lastWeek: 13,
      },
    });
  });
  beforeEach(async () => {
    await db.schoolTimetable.deleteMany({ where: { ownerId } });
  });
  afterAll(async () => {
    try {
      await db.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } });
    } finally {
      await db.$disconnect();
    }
  });
  it("replaces changed and deleted school activities while preserving manual courses", async () => {
    await saveSchoolSync(ownerId, payload, 0, db);
    await saveSchoolSync(
      ownerId,
      {
        ...payload,
        activities: [{ ...activity, identity: "new-fictional", location: "Changed Room" }],
      },
      1,
      db,
    );
    const school = await listSchoolCourses(ownerId, db);
    expect(school).toHaveLength(1);
    expect(school[0].location).toBe("Changed Room");
    expect(school[0].schoolWeeks).toEqual([1, 2, 3, 5, 7]);
    expect(await db.course.count({ where: { ownerId } })).toBe(1);
    expect((await readSchoolSync(ownerId, db)).version).toBe(2);
  });
  it("never replaces an existing snapshot with empty or invalid data", async () => {
    await saveSchoolSync(ownerId, payload, 0, db);
    await expect(saveSchoolSync(ownerId, { ...payload, activities: [] }, 1, db)).rejects.toThrow();
    expect((await readSchoolSync(ownerId, db)).version).toBe(1);
    expect(await listSchoolCourses(ownerId, db)).toHaveLength(1);
  });
  it("treats a snapshot from an earlier term as absent instead of failing the courses page", async () => {
    await db.schoolTimetable.create({
      data: { ownerId, payload: { ...payload, term: "2025/26 S2" }, version: 3 },
    });
    expect(await listSchoolCourses(ownerId, db)).toEqual([]);
    expect(await readSchoolSync(ownerId, db)).toEqual({
      version: 3,
      syncedAt: null,
      term: null,
      count: 0,
    });
    await saveSchoolSync(ownerId, payload, 3, db);
    expect(await listSchoolCourses(ownerId, db)).toHaveLength(1);
  });
  it("reports unsupported school data as a validation error", async () => {
    await expect(
      saveSchoolSync(
        ownerId,
        { ...payload, activities: [{ ...activity, weekPattern: "1-25" }] },
        0,
        db,
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
  it("allows only one writer with the same baseline revision", async () => {
    const results = await Promise.allSettled([
      saveSchoolSync(ownerId, payload, 0, db),
      saveSchoolSync(ownerId, payload, 0, db),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect((await readSchoolSync(ownerId, db)).version).toBe(1);
  });
  it("keeps each app account isolated and rejects stale updates", async () => {
    await saveSchoolSync(ownerId, payload, 0, db);
    expect(await listSchoolCourses(otherId, db)).toEqual([]);
    await expect(saveSchoolSync(ownerId, payload, 99, db)).rejects.toThrow("changed");
    expect((await readSchoolSync(ownerId, db)).version).toBe(1);
  });
});
