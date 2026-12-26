import { prisma } from "@/shared/lib/prisma";

/** Intero 32 bit >= 1. Lo snapshot non deve mai restituire 0. */
export async function nextSourceVersion() {
  const rows = await prisma.$queryRaw<Array<{ integer: number | bigint | string }>>`
    SELECT nextval('lcs_pass_source_version')::integer AS integer
  `;
  const n = Number(rows[0]?.integer);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error("lcs_pass.source_version_invalid");
  }
  return n;
}
