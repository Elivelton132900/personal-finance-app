import { NextResponse } from "next/server";
import { auth } from "@/auth";
import prisma from "@/lib/prisma";
import { requireAuth } from "@/lib/utils";
import z from "zod";

const monthYearQuerySchema = z.object({
  month: z.coerce.number().min(1).max(12).optional(),
  year: z.coerce.number().min(2000).optional(),
});

export async function GET(request: Request) {

 await requireAuth();

  const user = await auth();
  const iduser = user?.user?.id;

  try {
    const { searchParams } = new URL(request.url);
    const paramsObject = Object.fromEntries(searchParams.entries());
    const { month, year } = monthYearQuerySchema.parse(paramsObject);

    const hasPeriod = month !== undefined && year !== undefined;
    const initialDate = hasPeriod ? new Date(year, month - 1, 1) : null;
    const finalDate = hasPeriod ? new Date(year, month, 1) : null;

    const result = await prisma.$queryRaw`
      WITH budgets AS (
        SELECT
          b.category,
          b.fk_iduser,
          b.maximum
        FROM "Budgets" as b
        INNER JOIN "Users" AS u ON b.fk_iduser = u.iduser
        WHERE u.iduser = ${iduser}
      ),

      amountByBudget AS (
        SELECT
          t.amount,
          b.category as budget_category,
          b.maximum
        FROM "Transactions" AS t
        INNER JOIN budgets AS b
          ON b.fk_iduser = t.fk_iduser
          AND t.category = b.category
        WHERE (
          ${hasPeriod}::boolean = false
          OR (t.created_at >= ${initialDate} AND t.created_at < ${finalDate})
        )
      )

      SELECT
        SUM(a.amount),
        a.budget_category,
        a.maximum
      FROM amountByBudget AS a
      GROUP BY budget_category, maximum;
    `;

    return NextResponse.json({ data: result }, { status: 200 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Mês ou ano inválidos na URL" }, { status: 400 });
    }

    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
