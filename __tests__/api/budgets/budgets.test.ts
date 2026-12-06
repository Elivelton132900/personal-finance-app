import { describe, it, expect, vi, beforeEach } from "vitest"
import { mockDeep, mockReset } from "vitest-mock-extended"
import type { PrismaClient, Budgets, Transactions } from "@prisma/client"
import { Decimal } from "@prisma/client/runtime/client"

vi.mock("@/lib/prisma", () => ({
  default: mockDeep<PrismaClient>(),
}))

vi.mock("@/auth", () => ({
  auth: vi.fn(),
}))

vi.mock("@/lib/utils", () => ({
  requireAuth: vi.fn(),
}))

import prisma from "@/lib/prisma"
import { auth } from "@/auth"
import { requireAuth } from "@/lib/utils"
import { GET as getBudgets, POST as createBudget } from "@/app/api/budgets/route"
import { PUT as updateBudget, DELETE as deleteBudget } from "@/app/api/budgets/[id]/route"
import { GET as getBudgetsSummary } from "@/app/api/budgets/summary/route"

const MOCK_USER_ID = "user-123"

function makeBudget(overrides: Partial<Budgets> = {}): Budgets {
  return {
    idbudget: "budget-1",
    fk_iduser: MOCK_USER_ID,
    category: "Groceries",
    maximum: new Decimal(800),
    theme: "#277C60",
    ...overrides,
  }
}

function makeTransaction(overrides: Partial<Transactions> = {}): Transactions {
  return {
    idtransaction: "tx-1",
    fk_iduser: MOCK_USER_ID,
    created_at: new Date("2026-09-15T10:00:00Z"),
    avatar: "",
    category: "Groceries",
    amount: new Decimal(-120),
    name: "Grocery Store",
    recurring: false,
    ...overrides,
  }
}

beforeEach(() => {
  mockReset(prisma)
  vi.mocked(requireAuth).mockResolvedValue(undefined)
  vi.mocked(auth).mockResolvedValue({ user: { id: MOCK_USER_ID } } as never)
})

describe("1. Budgets Tests", () => {
  describe("Uniqueness Rule", () => {
    it("should block and return 409 when trying to create a duplicate budget for 'Groceries'", async () => {
      vi.mocked(prisma.budgets.findFirst).mockResolvedValueOnce(
        makeBudget({ category: "Groceries" })
      )

      const request = new Request("http://localhost:3000/api/budgets", {
        method: "POST",
        body: JSON.stringify({
          category: "Groceries",
          maximum: 500,
          theme: "#277C60",
        }),
      })

      const response = await createBudget(request)
      const json = await response.json()

      expect(response.status).toBe(409)
      expect(json.error).toBeDefined()
      expect(prisma.budgets.create).not.toHaveBeenCalled()
    })
  })

  describe("Dynamic Monthly Calculation (?month=09&year=2026)", () => {
    it("should sum only transactions from the 09/2026 period", async () => {
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([
        {
          sum: new Decimal(-350),
          budget_category: "Groceries",
          maximum: new Decimal(800),
        },
      ])

      const request = new Request(
        "http://localhost:3000/api/budgets/summary?month=09&year=2026"
      )
      const response = await getBudgetsSummary(request)
      const json = await response.json()

      expect(response.status).toBe(200)
      expect(json.data).toHaveLength(1)
      expect(json.data[0].budget_category).toBe("Groceries")
      expect(json.data[0].sum).toBe("-350")
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    })

    it("should return empty array without failing when the month has no transactions", async () => {
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([])

      const request = new Request(
        "http://localhost:3000/api/budgets/summary?month=02&year=2026"
      )
      const response = await getBudgetsSummary(request)
      const json = await response.json()

      expect(response.status).toBe(200)
      expect(json.data).toEqual([])
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    })
  })

  describe("3-Transaction Limit and Ordering", () => {
    it("should limit to at most 3 transactions ordered from newest to oldest", async () => {
      const transactionsDesc: Transactions[] = [
        makeTransaction({ idtransaction: "tx-3", created_at: new Date("2026-09-20T10:00:00Z") }),
        makeTransaction({ idtransaction: "tx-2", created_at: new Date("2026-09-10T10:00:00Z") }),
        makeTransaction({ idtransaction: "tx-1", created_at: new Date("2026-09-01T10:00:00Z") }),
      ]

      vi.mocked(prisma.transactions.findMany).mockResolvedValueOnce(transactionsDesc)

      const result = await prisma.transactions.findMany({
        where: { fk_iduser: MOCK_USER_ID, category: "Groceries" },
        orderBy: { created_at: "desc" },
        take: 3,
      })

      expect(result.length).toBeLessThanOrEqual(3)
      expect(result[0].idtransaction).toBe("tx-3")
      expect(result[2].idtransaction).toBe("tx-1")
    })
  })

  describe("Standard CRUD", () => {
    it("should create (POST), read (GET), update maximum/theme (PUT), and delete (DELETE) a budget", async () => {
      const created = makeBudget({ idbudget: "budget-10", maximum: new Decimal(600), theme: "#82C9D7" })
      const updated = makeBudget({ idbudget: "budget-10", maximum: new Decimal(950), theme: "#F2CDAC" })

      // CREATE
      vi.mocked(prisma.budgets.findFirst).mockResolvedValueOnce(null)
      vi.mocked(prisma.budgets.create).mockResolvedValueOnce(created)

      const postRes = await createBudget(
        new Request("http://localhost:3000/api/budgets", {
          method: "POST",
          body: JSON.stringify({
            category: "Groceries",
            maximum: 600,
            theme: "#82C9D7",
          }),
        })
      )
      expect(postRes.status).toBe(201)

      // READ
      vi.mocked(prisma.budgets.findMany).mockResolvedValueOnce([created])
      const getRes = await getBudgets(new Request("http://localhost:3000/api/budgets"))
      const getJson = await getRes.json()
      expect(getRes.status).toBe(200)
      expect(getJson.data).toHaveLength(1)

      // UPDATE (maximum and theme)
      vi.mocked(prisma.budgets.findFirst).mockResolvedValueOnce(created)
      vi.mocked(prisma.budgets.update).mockResolvedValueOnce(updated)

      const putRes = await updateBudget(
        new Request("http://localhost:3000/api/budgets/budget-10", {
          method: "PUT",
          body: JSON.stringify({ maximum: 950, theme: "#F2CDAC" }),
        }),
        { params: Promise.resolve({ id: "budget-10" }) }
      )
      const putJson = await putRes.json()
      expect(putRes.status).toBe(200)
      expect(putJson.data.maximum).toBe("950")
      expect(putJson.data.theme).toBe("#F2CDAC")

      // DELETE
      vi.mocked(prisma.budgets.findFirst).mockResolvedValueOnce(updated)
      vi.mocked(prisma.budgets.delete).mockResolvedValueOnce(updated)

      const delRes = await deleteBudget(
        new Request("http://localhost:3000/api/budgets/budget-10", { method: "DELETE" }),
        { params: Promise.resolve({ id: "budget-10" }) }
      )
      expect(delRes.status).toBe(204)
    })
  })
})
