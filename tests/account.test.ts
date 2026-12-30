import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'

import { claimGuestOrders, syncAccount, updateAccount } from '@/lib/auth'
import { db } from '@/lib/db'
import { batchItems, orders, users } from '@/lib/db/schema'
import { getOrderByCode, getPublicOrder, getStampCard, listOrdersForAccount, markPaid, releaseOrder, reserve } from '@/lib/orders'

import { buyer, resetDatabase, seedWeek } from './helpers'

beforeEach(resetDatabase)

const account = (email: string, uid = crypto.randomUUID()) =>
  syncAccount({ supabaseUid: uid, email, name: 'Alex' })

type Week = Awaited<ReturnType<typeof seedWeek>>

const orderIn = (week: Week, email: string) =>
  reserve({
    ...buyer,
    email,
    pickupSlotId: week.slotIds[0],
    items: [{ flavorId: week.flavorIds.Snickerdoodle, quantity: 1 }],
  })

// Only one week takes orders at a time, so a test with two buyers shares one week.
async function guestOrder(email: string) {
  const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
  return orderIn(week, email)
}

describe('signing in', () => {
  it('creates an account the first time and reuses it after', async () => {
    const first = await account('alex@example.com')
    const again = await account('alex@example.com')

    expect(again.id).toBe(first.id)
    expect(await db.select().from(users)).toHaveLength(1)
  })

  it('keeps the same account when Google reports a changed email', async () => {
    const uid = crypto.randomUUID()
    const first = await syncAccount({ supabaseUid: uid, email: 'old@example.com', name: 'Alex' })
    const moved = await syncAccount({ supabaseUid: uid, email: 'new@example.com', name: 'Alex' })

    expect(moved.id).toBe(first.id)
    expect(moved.email).toBe('new@example.com')
  })
})

describe('claiming past guest orders', () => {
  it('claims orders placed with the same email', async () => {
    const order = await guestOrder('alex@example.com')
    const alex = await account('alex@example.com')

    expect(await claimGuestOrders(alex)).toBe(1)

    const [saved] = await db.select().from(orders).where(eq(orders.orderCode, order.orderCode))
    expect(saved.userId).toBe(alex.id)
  })

  it('ignores case, the way people type their address', async () => {
    await guestOrder('Alex@Example.com')
    const alex = await account('alex@example.com')

    expect(await claimGuestOrders(alex)).toBe(1)
  })

  it('never claims an order placed with a different email', async () => {
    const other = await guestOrder('someone-else@example.com')
    const alex = await account('alex@example.com')

    expect(await claimGuestOrders(alex)).toBe(0)

    const [saved] = await db.select().from(orders).where(eq(orders.orderCode, other.orderCode))
    expect(saved.userId).toBeNull()
  })

  it('never takes an order that already belongs to someone', async () => {
    const order = await guestOrder('alex@example.com')
    const alex = await account('alex@example.com')
    await claimGuestOrders(alex)

    const impostor = await syncAccount({
      supabaseUid: crypto.randomUUID(),
      email: 'alex@example.com'.toUpperCase(),
      name: 'Not Alex',
    })
    expect(await claimGuestOrders(impostor)).toBe(0)

    const [saved] = await db.select().from(orders).where(eq(orders.orderCode, order.orderCode))
    expect(saved.userId).toBe(alex.id)
  })
})

describe('what an account can see', () => {
  it('lists only its own orders', async () => {
    const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
    await orderIn(week, 'alex@example.com')
    await orderIn(week, 'someone-else@example.com')
    const alex = await account('alex@example.com')
    await claimGuestOrders(alex)

    const mine = await listOrdersForAccount(alex.id)

    expect(mine).toHaveLength(1)
  })

  it('saves details for the next checkout', async () => {
    const alex = await account('alex@example.com')

    const saved = await updateAccount(alex.id, { name: 'Alex Maity', phone: '2065550123' })

    expect(saved.name).toBe('Alex Maity')
    expect(saved.phone).toBe('2065550123')
  })
})

describe('the free cookie', () => {
  it('comes with the first order, without asking', async () => {
    const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
    const alex = await account('alex@example.com')

    const first = await reserve(
      { ...buyer, email: alex.email, pickupSlotId: week.slotIds[0],
        items: [{ flavorId: week.flavorIds.Snickerdoodle, quantity: 1 }] },
      alex.id,
    )
    expect(first.freeCookieCount).toBe(1)

    const [after] = await db.select().from(users).where(eq(users.id, alex.id))
    expect(after.freeCookieUsedAt).not.toBeNull()
  })

  it('comes only once', async () => {
    const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
    const alex = await account('alex@example.com')
    const order = () =>
      reserve(
        { ...buyer, email: alex.email, pickupSlotId: week.slotIds[0],
          items: [{ flavorId: week.flavorIds.Snickerdoodle, quantity: 1 }] },
        alex.id,
      )

    expect((await order()).freeCookieCount).toBe(1)
    // The second order still goes through: nothing came off the total, so a spent cookie
    // is not a reason to refuse a sale.
    expect((await order()).freeCookieCount).toBe(0)
  })

  it('goes to nobody when the order has no account', async () => {
    const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
    const guest = await reserve({
      ...buyer,
      pickupSlotId: week.slotIds[0],
     
      items: [{ flavorId: week.flavorIds.Snickerdoodle, quantity: 1 }],
    })
    expect(guest.freeCookieCount).toBe(0)
  })

  it('stacks on the cookies the order earned on its size', async () => {
    const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
    const alex = await account('alex@example.com')

    const order = await reserve(
      { ...buyer, email: alex.email, pickupSlotId: week.slotIds[0],
        items: [{ flavorId: week.flavorIds.Snickerdoodle, quantity: 3 }] },
      alex.id,
    )

    // Three cookies earn one, and the account's own cookie is a second.
    expect(order.freeCookieCount).toBe(2)
  })

  it('takes nothing off the total', async () => {
    const week = await seedWeek({ stock: { Snickerdoodle: 20 }, capacity: 20 })
    const alex = await account('alex@example.com')
    const items = [{ flavorId: week.flavorIds.Snickerdoodle, quantity: 2 }]

    const paid = await reserve(
      { ...buyer, email: alex.email, pickupSlotId: week.slotIds[0], items },
      alex.id,
    )
    const plain = await reserve(
      { ...buyer, email: alex.email, pickupSlotId: week.slotIds[0], items },
      alex.id,
    )
    expect(paid.totalCents).toBe(plain.totalCents)
  })
})

describe('the stamp card', () => {
  const flavors = { Snickerdoodle: 40, Biscoff: 3 }

  async function setup() {
    const week = await seedWeek({ stock: flavors, capacity: 40 })
    const alex = await account('alex@example.com')
    const buy = (quantity: number, extra: { loyaltyFlavorId?: string } = {}, as: string | null = alex.id) =>
      reserve(
        { ...buyer, email: alex.email, pickupSlotId: week.slotIds[0], ...extra,
          items: [{ flavorId: week.flavorIds.Snickerdoodle, quantity }] },
        as,
      )
    const pay = async (order: { orderId: string; totalCents: number }) =>
      markPaid(order.orderId, { paymentIntentId: `pi_${order.orderId}`, amountCents: order.totalCents })
    const left = async (name: keyof typeof flavors) =>
      (await db.select().from(batchItems).where(eq(batchItems.flavorId, week.flavorIds[name])))[0].quantityRemaining
    const stamps = async () => (await getStampCard(alex.id)).stamps
    return { week, alex, buy, pay, left, stamps, biscoff: week.flavorIds.Biscoff }
  }

  it('counts one stamp for each cookie, once it is paid for', async () => {
    const { buy, pay, stamps } = await setup()
    const order = await buy(2)
    expect(await stamps()).toBe(0)
    await pay(order)
    expect(await stamps()).toBe(2)
  })

  it('spends five stamps and one cookie of stock, and keeps the rest', async () => {
    const { buy, pay, stamps, left, biscoff } = await setup()
    await pay(await buy(6))
    const order = await buy(1, { loyaltyFlavorId: biscoff })

    expect(order.totalCents).toBe(300)
    expect(await left('Biscoff')).toBe(2)
    expect(await stamps()).toBe(1)
    await pay(order)
    expect(await stamps()).toBe(2)
    expect((await getOrderByCode(order.orderCode))?.loyaltyFlavor).toBe('Biscoff')
  })

  it('holds both cookies when the free one is a flavor in the cart', async () => {
    const { buy, pay, left, week } = await setup()
    await pay(await buy(5))
    await buy(2, { loyaltyFlavorId: week.flavorIds.Snickerdoodle })
    expect(await left('Snickerdoodle')).toBe(40 - 5 - 3)
  })

  it('refuses a card that is not full, and takes nothing', async () => {
    const { buy, pay, left, biscoff } = await setup()
    await pay(await buy(4))
    await expect(buy(1, { loyaltyFlavorId: biscoff })).rejects.toThrow('4 of 5 stamps')
    expect(await left('Biscoff')).toBe(3)
    expect(await left('Snickerdoodle')).toBe(36)
  })

  it('pays for one free cookie when two checkouts use the card at once', async () => {
    const { buy, pay, left, stamps, biscoff } = await setup()
    await pay(await buy(5))
    const tries = await Promise.allSettled([1, 2, 3, 4].map(() => buy(1, { loyaltyFlavorId: biscoff })))
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1)
    expect(await left('Biscoff')).toBe(2)
    expect(await stamps()).toBe(0)
  })

  it('gives everything back when the checkout is never paid', async () => {
    const { buy, pay, left, stamps, biscoff } = await setup()
    await pay(await buy(5))
    const order = await buy(1, { loyaltyFlavorId: biscoff })
    await releaseOrder(order.orderId)

    expect(await stamps()).toBe(5)
    expect(await left('Biscoff')).toBe(3)
    expect(await left('Snickerdoodle')).toBe(35)
  })

  it('moves the account cookie to the next order when the first is never paid', async () => {
    const { alex, buy } = await setup()
    const first = await buy(1)
    expect(first.freeCookieCount).toBe(1)
    await releaseOrder(first.orderId)
    const [after] = await db.select().from(users).where(eq(users.id, alex.id))
    expect(after.freeCookieUsedAt).toBeNull()
    expect((await buy(1)).freeCookieCount).toBe(1)
  })

  it('leaves a spent account cookie spent when another order expires', async () => {
    const { alex, buy, pay } = await setup()
    await pay(await buy(1))
    await releaseOrder((await buy(1)).orderId)
    const [after] = await db.select().from(users).where(eq(users.id, alex.id))
    expect(after.freeCookieUsedAt).not.toBeNull()
  })

  it('gives a guest no free cookie, and the stamps once they sign in', async () => {
    const { alex, buy, pay, left, stamps, biscoff } = await setup()
    await pay(await buy(3, { loyaltyFlavorId: biscoff }, null))
    expect(await left('Biscoff')).toBe(3)
    await claimGuestOrders(alex)
    expect(await stamps()).toBe(3)
  })

  it('gives no stamps for orders from before the card', async () => {
    const { alex, buy, pay, stamps } = await setup()
    const old = await buy(4)
    await pay(old)
    await db.update(orders).set({ createdAt: new Date('2026-11-01T00:00:00Z') }).where(eq(orders.userId, alex.id))
    expect(await stamps()).toBe(0)
    expect((await getPublicOrder(old.orderCode))?.stamps).toBe(0)
    await pay(await buy(2))
    expect(await stamps()).toBe(2)
  })
})
