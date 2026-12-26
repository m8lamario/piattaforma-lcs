import { NextRequest, NextResponse } from "next/server";
import { runPassSyncCron } from "@/features/lcs-pass/data/worker";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const expected = process.env.CRON_SECRET ?? process.env.JOB_SECRET;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  return header === `Bearer ${expected}`;
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const result = await runPassSyncCron();
  return NextResponse.json(result);
}

export async function GET(request: NextRequest) {
  return POST(request);
}
