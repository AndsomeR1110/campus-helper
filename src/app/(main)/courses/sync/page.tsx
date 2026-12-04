import { getTranslations } from "@/lib/i18n/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageContainer, TopBar } from "@/components/layout";
import { getCurrentUser } from "@/features/courses/server";
import { ConnectionSkeleton, SchoolTimetableConnection } from "@/features/school-timetable";

export const metadata: Metadata = { title: "School timetable" };

async function Content() {
  const user = await getCurrentUser();
  return <SchoolTimetableConnection key={user.id} actorId={user.id} />;
}

export default async function Page() {
  const t = await getTranslations();
  return (
    <>
      <TopBar title={t("School timetable")} backHref="/courses" />
      <PageContainer width="content">
        <Suspense fallback={<ConnectionSkeleton />}>
          <Content />
        </Suspense>
      </PageContainer>
    </>
  );
}
