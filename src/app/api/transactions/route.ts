import { NextResponse } from "next/server"
import { auth } from "@/auth"
import prisma from "@/lib/prisma"
import { requireAuth } from "@/lib/utils"
import { Prisma } from "@prisma/client"
import { z } from "zod"
import { Decimal } from "@prisma/client/runtime/client"

const transactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).catch(1),
  search: z.string().default(""),
  category: z.string().default(""),
  orderby: z
    .enum([
      "latest",
      "oldest",
      "a-z",
      "z-a",
      "highest-value",
      "lowest-value",
    ])
    .catch("latest"),
})

const ordernationMap: Record<string, Prisma.TransactionsOrderByWithRelationInput> = {
  latest: { created_at: "desc" },
  oldest: { created_at: "asc" },
  "a-z": { name: "asc" },
  "z-a": { name: "desc" },
  "highest-value": { amount: "desc" },
  "lowest-value": { amount: "asc" },
}

export async function GET(request: Request) {
  await requireAuth()

  const session = await auth()
  const iduser = session?.user?.id

  if (!iduser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const paramsObject = Object.fromEntries(searchParams.entries())
  const { page, search, category, orderby } =
    transactionsQuerySchema.parse(paramsObject)

  const conditionsWhere: Prisma.TransactionsWhereInput = {
    fk_iduser: iduser,
  }

  if (search) {
    conditionsWhere.name = {
      contains: search,
      mode: "insensitive",
    }
  }

  if (category) {
    conditionsWhere.category = {
      contains: category,
      mode: "insensitive",
    }
  }

  const ordernation = ordernationMap[orderby] || { created_at: "desc" }
  const itensPerPage = 10
  const itensPerSkip = (page - 1) * itensPerPage

  const [transactions, totalCount] = await Promise.all([
    prisma.transactions.findMany({
      where: conditionsWhere,
      take: itensPerPage,
      skip: itensPerSkip,
      orderBy: ordernation,
    }),
    prisma.transactions.count({
      where: conditionsWhere,
    }),
  ])

  const totalPages = Math.ceil(totalCount / itensPerPage)

  return NextResponse.json(
    {
      data: transactions,
      meta: {
        currentPage: page,
        totalPages,
        totalItems: totalCount,
      },
    },
    { status: 200 }
  )
}

const transactionSchema = z.object({
  amount: z.number(),
  avatar: z.string(),
  category: z.string().min(1),
  name: z.string().min(3),
  recurring: z.boolean(),
})

export async function POST(request: Request) {
  await requireAuth()

  try {
    const user = await auth()
    const idUser = user?.user?.id

    if (!idUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json()
    const validatedBody = transactionSchema.parse(body)

    const budgets = await prisma.budgets.findMany({
      where: { fk_iduser: idUser },
    })

    const categories = budgets.map((budget) => budget.category)

    if (!categories.includes(validatedBody.category)) {
      return NextResponse.json(
        { error: "Category does not exist" },
        { status: 404 }
      )
    }

    const result = await prisma.transactions.create({
      data: {
        amount: new Decimal(validatedBody.amount),
        avatar: validatedBody.avatar,
        category: validatedBody.category,
        name: validatedBody.name,
        recurring: validatedBody.recurring,
        fk_iduser: idUser,
      },
    })

    return NextResponse.json({ data: result }, { status: 201 })
  } catch (e) {
    if (e instanceof z.ZodError) {
      return NextResponse.json({ error: e.issues }, { status: 400 })
    }

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    )
  }
}
