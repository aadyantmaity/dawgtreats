"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { CartNotices, EmptyCart, reconcile, useCart } from "@/components/cart";
import { track } from "@/lib/analytics/track";
import { Button } from "@/components/ui/button";
import { SignInWithGoogle } from "@/components/sign-in";
import { StampCard } from "@/components/stamp-card";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/loading";
import { Message } from "@/components/ui/message";
import { messageFromBody } from "@/lib/errors";
import type { MenuItem } from "@/lib/inventory";
import { CARD_SIZE, WEEKDAY_CENTS, formatCents, priceOrder } from "@/lib/money";
import type { StampCard as Stamps } from "@/lib/orders";
import { LIMITS, MESSAGES, emailError, formatPhoneInput, nameError, phoneError } from "@/lib/validation";
import { IconCalendarX, IconLock } from "@tabler/icons-react";

export type SlotChoice = {
  id: string;
  day: string;
  /** The whole window, both ends, as "12:00\u201312:30 PM". */
  window: string;
  spotsLeft: number;
  /** Collected the day it is ordered, which is what the fee is for. */
  weekday: boolean;
  /** Today's window, with less than the lead time left on it. */
  closing: boolean;
};

const LOW_SPOTS = 2;

type Row = MenuItem & { quantity: number };

// A dropdown hides most pickup times behind a tap. It also arrives with one already chosen.
function SlotPicker({
  slots,
  value,
  onChange,
  invalid,
  errorId,
}: {
  slots: SlotChoice[];
  value: string;
  onChange: (id: string) => void;
  invalid: boolean;
  errorId: string;
}) {
  return (
    // The refusal is a sibling of this group, so the group has to point at it: otherwise
    // someone who moves back to the times never hears why they were refused.
    <fieldset aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined}>
      <legend className="sr-only">Pickup time</legend>
      {/* A window is a row, not a chip. There are a handful of them and each carries a day,
          a span of hours and what it costs, which is more than fits in a tile two inches
          wide. Grouping by day on top of that left a lone chip under every heading. */}
      <div className="flex flex-col gap-2">
        {slots.map((slot) => {
          // A window closed for the hour cannot be chosen either, so it wears the same
          // unavailable state. The label below says which of the two it is.
          const full = slot.spotsLeft <= 0 || slot.closing;
          return (
            <label
              key={slot.id}
              className={`group flex min-h-control cursor-pointer items-center justify-between gap-3 rounded-control-sm border px-4 py-3 transition ease-spring has-checked:border-transparent has-checked:bg-action has-checked:text-on-action has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${
                full
                  ? "cursor-default border-default bg-disabled text-disabled"
                  : "border-default bg-surface hover:bg-hover"
              }`}
            >
              <input
                type="radio"
                name="pickup-slot"
                value={slot.id}
                checked={slot.id === value}
                disabled={full}
                onChange={() => onChange(slot.id)}
                className="sr-only"
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">
                  {slot.day} {slot.window}
                </span>
                {/* The row already names the day, so the charge does not have to. */}
                {slot.weekday && !slot.closing && (
                  <span className="text-xs text-secondary group-has-checked:text-on-action">
                    +{formatCents(WEEKDAY_CENTS)}
                  </span>
                )}
              </span>
              {/* The count sets its own colour, so on the chosen row it would stay grey on
                  ink. Chosen wins. */}
              <span
                className={`shrink-0 text-xs group-has-checked:text-on-action ${
                  full || slot.spotsLeft > LOW_SPOTS ? "text-tertiary" : "text-urgent"
                }`}
              >
                {slot.closing
                  ? "closed"
                  : full
                    ? "full"
                    : `${slot.spotsLeft} ${slot.spotsLeft === 1 ? "spot" : "spots"}`}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

// A full card buys a flavor by name, so it is chosen here rather than left to the baker.
function RewardPicker({
  choices,
  value,
  onChange,
}: {
  choices: MenuItem[];
  value: string;
  onChange: (id: string) => void;
}) {
  const tile =
    "flex cursor-pointer items-center justify-center rounded-control-sm border border-default p-3 text-center text-sm font-medium transition ease-spring hover:bg-hover has-checked:border-transparent has-checked:bg-success has-checked:text-success has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus";
  return (
    <Card title="Your free cookie is ready" className="order-3 lg:order-2 lg:col-span-2">
      <p className="mb-4 text-sm text-secondary">You filled your stamp card. Pick a flavor.</p>
      <fieldset className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <legend className="sr-only">Free cookie flavor</legend>
        {choices.map((flavor) => (
          <label key={flavor.id} className={`${tile} flex-col gap-2`}>
            <input
              type="radio"
              name="reward"
              checked={flavor.id === value}
              onChange={() => onChange(flavor.id)}
              className="sr-only"
            />
            {flavor.imageUrl && (
              <Image
                src={flavor.imageUrl}
                alt=""
                width={200}
                height={200}
                className="cookie-cutout size-20 object-contain"
              />
            )}
            {flavor.name}
          </label>
        ))}
        <label className={`${tile} col-span-full`}>
          <input
            type="radio"
            name="reward"
            checked={value === ""}
            onChange={() => onChange("")}
            className="sr-only"
          />
          Save it for later
        </label>
      </fieldset>
    </Card>
  );
}

function OrderSummary({
  rows,
  total,
  welcome,
  reward,
  stampNote,
  fee,
  className,
}: {
  rows: Row[];
  total: number;
  welcome: boolean;
  reward: string | null;
  stampNote: string | null;
  fee: number;
  className: string;
}) {
  return (
    <Card title="Your order" className={className}>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex justify-between gap-4">
            <span>
              {row.quantity} × {row.name}
            </span>
            <span className="tabular-nums">{formatCents(row.priceCents * row.quantity)}</span>
          </li>
        ))}
        {welcome && (
          <li className="flex justify-between gap-4 text-success">
            <span>
              1 × New account free cookie
            </span>
            <span className="tabular-nums">{formatCents(0)}</span>
          </li>
        )}
      </ul>
      {fee > 0 && (
        <div className="mt-2 flex justify-between gap-4 text-secondary">
          <span>Weekday pickup</span>
          <span className="tabular-nums">+{formatCents(fee)}</span>
        </div>
      )}
      <div className="mt-3 flex justify-between border-t border-default pt-3 font-semibold">
        <span>Total</span>
        <span className="tabular-nums">{formatCents(total)}</span>
      </div>
      {reward && <p className="mt-2 text-sm text-success">Plus a free {reward} from your stamp card</p>}
      {stampNote && <p className="mt-2 text-sm text-secondary">{stampNote}</p>}
    </Card>
  );
}

// On a phone this is the only Pay there is. It goes flat until the form is ready, but it
// still presses: a dead button is a dead end, and submitting is what names the gaps.
function PayBar({
  count,
  total,
  ready,
  blocked,
  pending,
}: {
  count: number;
  total: number;
  ready: boolean;
  blocked: boolean;
  pending: boolean;
}) {
  return (
    <div className="fixed inset-x-6 bottom-6 z-40 sm:hidden">
      {/* The inner pill is 12px shorter than the bar, so the padding that keeps it off the
          right edge is half that: any less and it rides over the bar's own curve. */}
      <div
        className={`flex h-fab items-center justify-between gap-3 rounded-pill pr-1.5 pl-5 transition-colors ${
          ready ? "bg-action text-on-action shadow-lg" : "bg-disabled text-disabled"
        }`}
      >
        {/* The count moved into the button beside it, so this says the money and nothing else. */}
        <span className="text-sm whitespace-nowrap">{formatCents(total)}</span>
        <button
          type="submit"
          disabled={blocked}
          className={`inline-flex h-control shrink-0 items-center gap-2 rounded-pill px-4 text-sm font-medium whitespace-nowrap transition-colors ${
            ready ? "bg-page text-primary" : "bg-disabled text-disabled"
          }`}
        >
          {pending ? (
            <Spinner className="size-4" />
          ) : (
            <>
              <IconLock aria-hidden className="size-4" />
              Pay for {count} {count === 1 ? "cookie" : "cookies"}
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export function CheckoutForm({
  menu,
  slots,
  zone,
  contact,
  card,
  welcome,
}: {
  menu: MenuItem[];
  slots: SlotChoice[];
  zone: string;
  contact: { name: string; email: string; phone: string };
  /** Null for a guest, who has no card to count. */
  card: Stamps | null;
  /** The account's one free cookie is unspent, so this order gets it. */
  welcome: boolean;
}) {
  const { lines, count, clear } = useCart();
  const router = useRouter();
  const submitting = useRef(false);
  const slotErrorId = useId();
  const leaving = useRef(false);

  useEffect(() => reconcile(menu), [menu]);

  useEffect(() => {
    // "No slot worked for me" and "I changed my mind" look identical without this.
    track("checkout_reached", slots.length === 0 ? "no slots" : undefined);
    // Once per visit to the page, not on every edit to the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [slotId, setSlotId] = useState("");
  const [name, setName] = useState(contact.name);
  const [email, setEmail] = useState(contact.email);
  const [phone, setPhone] = useState(formatPhoneInput(contact.phone));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [rewardId, setRewardId] = useState("");
  const [touched, setTouched] = useState({ name: false, email: false, phone: false });
  const [seenSlots, setSeenSlots] = useState(slots);
  if (seenSlots !== slots) {
    setSeenSlots(slots);
    if (slotId && !slots.some((slot) => slot.id === slotId && slot.spotsLeft > 0)) setSlotId("");
  }
  const [attempt, setAttempt] = useState(0);

  const fieldErrors = {
    name: nameError(name),
    email: emailError(email),
    phone: phoneError(phone),
  };
  const incomplete = Object.values(fieldErrors).some(Boolean) || !slotId;
  const empty = { name: !name.trim(), email: !email.trim(), phone: !phone.trim() };
  // An empty field says it is required from the start, the same as the pickup times do.
  // A half-typed one is a different matter: it waits to be left before it complains about
  // the shape of what is there.
  const shown = (field: keyof typeof fieldErrors) =>
    touched[field] || empty[field] ? (fieldErrors[field] ?? undefined) : undefined;
  const touch = (field: keyof typeof fieldErrors) => () =>
    setTouched((was) => ({ ...was, [field]: true }));

  // A window closed for the hour is as unusable as a full one, so it counts the same way
  // towards "nothing left to pick".
  const open = slots.filter((slot) => slot.spotsLeft > 0 && !slot.closing);
  const slotRefused = attempt > 0 && !slotId;

  const onMenu = new Map(menu.map((item) => [item.id, item]));
  const rows = lines.flatMap((line) => {
    const item = onMenu.get(line.flavorId);
    return item ? [{ ...item, quantity: line.quantity }] : [];
  });
  // The fee follows the chosen window, so the total moves the moment a same-day one is
  // picked. The server prices it again from the window it actually books; this is only so
  // the number on screen is never a surprise at Stripe.
  const weekday = slots.some((slot) => slot.id === slotId && slot.weekday);
  const deal = priceOrder(
    rows.map((row) => ({ name: row.name, quantity: row.quantity, unitPriceCents: row.priceCents })),
    weekday,
  );
  const total = deal.totalCents;
  const shortfalls = rows.flatMap((row) =>
    row.remaining !== null && row.quantity > row.remaining
      ? [`${row.name}: only ${row.remaining} left. Lower it in your cart to continue.`]
      : [],
  );
  // The cart gets its cookies first, so a flavor it empties cannot also be the free one.
  const cardFull = card !== null && card.stamps >= CARD_SIZE;
  const rewards = cardFull
    ? menu.filter((item) => {
        const wanted = rows.find((row) => row.id === item.id)?.quantity ?? 0;
        return item.remaining === null || item.remaining > wanted;
      })
    : [];
  const reward = rewards.find((item) => item.id === rewardId) ?? null;
  const after = (card?.stamps ?? 0) + count - (reward ? CARD_SIZE : 0);
  const stampNote =
    !cardFull
      ? null
      : `${count} ${count === 1 ? "stamp" : "stamps"} from this order. ${
          after >= CARD_SIZE ? "That fills your card." : `Then you have ${after} of ${CARD_SIZE}.`
        }`;
  const summary = {
    rows,
    total,
    welcome,
    reward: reward?.name ?? null,
    stampNote,
    fee: deal.feeCents,
  };
  // Rendered twice, like the order summary. A guest sees the stamps this cart is worth.
  // A full card is the flavor picker instead, so it is not shown again here.
  const stampCard = (className: string) =>
    cardFull ? null : (
      <StampCard
        stamps={card?.stamps ?? 0}
        photos={card?.photos ?? []}
        adding={rows.flatMap((row) => Array<string | null>(row.quantity).fill(row.imageUrl))}
        title={card ? undefined : `Sign in to get ${count === 1 ? "this stamp" : "these stamps"}`}
        className={className}
      >
        {card ? null : (
          <>
            <p className="mb-4 text-sm text-secondary">
              Your first order with an account also comes with a free cookie.
            </p>
            <SignInWithGoogle next="/checkout" />
          </>
        )}
      </StampCard>
    );
  // The server refuses a cart over the per-order cap, so the page must refuse it first and
  // say by how much. Otherwise Pay is pressable and answers with a 400 and no way forward.
  const overCap = count > LIMITS.perOrderMax;
  if (overCap) {
    shortfalls.push(
      `${count} cookies is over the ${LIMITS.perOrderMax} per order. Remove ${count - LIMITS.perOrderMax} in your cart to continue.`,
    );
  }

  // One answer for both submit buttons. This one stays enabled while a field is empty,
  // because pressing it is how someone finds out which field that is.
  const blocked = pending || open.length === 0 || shortfalls.length > 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // React state updates aren't synchronous, so a second click can fire before the
    // disabled button re-renders. `submitting` is a ref, so it blocks that click right away.
    if (submitting.current) return;
    submitting.current = true;
    // Cleared before the validation return, so a refused submit also drops the last message.
    setError(null);
    setAttempt((was) => was + 1);
    setTouched({ name: true, email: true, phone: true });
    if (incomplete) {
      submitting.current = false;
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          phone,
          pickupSlotId: slotId,
          loyaltyFlavorId: reward?.id,
          items: rows.map((row) => ({ flavorId: row.id, quantity: row.quantity })),
        }),
      });
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(messageFromBody(data, `Checkout failed (${response.status})`));
        // 409 means something was taken while this page sat open. The counts on screen
        // are now wrong, and the one that was taken may be the chosen one.
        if (response.status === 409) router.refresh();
        return;
      }
      if (data && typeof data === "object" && "url" in data && typeof data.url === "string") {
        clear();
        // Stay locked: assigning location does not stop this component, so clearing the
        // lock now would re-enable the button while Stripe's page is still loading.
        leaving.current = true;
        window.location.assign(data.url);
        return;
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      if (!leaving.current) {
        setPending(false);
        submitting.current = false;
      }
    }
  }

  // Rendered in both states: an emptied cart is exactly when someone needs telling why.
  if (rows.length === 0) {
    return (
      <>
        <CartNotices className="mt-8 empty:mt-0" />
        <EmptyCart ordersOpen />
      </>
    );
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="mt-8 grid gap-6 pb-24 sm:pb-0 lg:grid-cols-3 lg:items-start"
    >
      <CartNotices className="order-1 mt-8 empty:mt-0 lg:col-span-2" />
      {/* Rendered twice: above the fields on a phone, beside them on a laptop. */}
      <OrderSummary {...summary} className="order-2 lg:hidden" />
      {stampCard("order-2 lg:hidden")}

      {rewards.length > 0 && <RewardPicker choices={rewards} value={reward?.id ?? ""} onChange={setRewardId} />}

      <Card title="Pickup time" className={`order-3 lg:col-span-2 ${rewards.length > 0 ? "lg:order-4" : ""}`}>
        {open.length === 0 ? (
          <p className="flex items-start gap-2 text-secondary">
            <IconCalendarX aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>No pickup times left. Try again later.</span>
          </p>
        ) : (
          <>
            <p className="mb-4 text-sm text-tertiary">
              All times are {zone}.
            </p>
            <SlotPicker
              slots={slots}
              value={slotId}
              onChange={setSlotId}
              invalid={Boolean(slotRefused)}
              errorId={slotErrorId}
            />
            {/* A group of radios is never left, so a blur cannot bring this on the way the
                contact fields get theirs. It stands from the start, quiet, and turns into
                a refusal once Pay has been pressed. */}
            {!slotId && (
              <p
                id={slotErrorId}
                className="mt-3 text-sm text-error"
                // Only a refusal interrupts a screen reader. On arrival this is a label.
                role={slotRefused ? "alert" : undefined}
              >
                {MESSAGES.slotRequired}
              </p>
            )}
          </>
        )}
      </Card>

      <Card title="Where to find you" className="order-4 lg:order-5 lg:col-span-2">
        <div className="flex flex-col gap-4">
          <Input
            label="Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={touch("name")}
            error={shown("name")}
            invalid={Boolean(fieldErrors.name) && (touched.name || attempt > 0)}
            attempt={attempt}
            placeholder="Alex Rivera"
            autoComplete="name"
            maxLength={LIMITS.nameMax}
          />
          <Input
            label="Email"
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={touch("email")}
            error={shown("email")}
            invalid={Boolean(fieldErrors.email) && (touched.email || attempt > 0)}
            attempt={attempt}
            autoComplete="email"
            maxLength={LIMITS.emailMax}
            placeholder="alex@uw.edu"
            hint="I&apos;ll send your order code here."
          />
          <Input
            label="Phone"
            required
            type="tel"
            value={phone}
            onChange={(e) => setPhone(formatPhoneInput(e.target.value))}
            onBlur={touch("phone")}
            error={shown("phone")}
            invalid={Boolean(fieldErrors.phone) && (touched.phone || attempt > 0)}
            attempt={attempt}
            autoComplete="tel"
            inputMode="tel"
            placeholder="(425) 555-0142"
          />
        </div>
      </Card>

      {/* Last on a phone, where the sticky bar already carries Pay, and beside the pickup
          card on a laptop. */}
      <div
        className={`order-6 flex flex-col gap-6 ${rewards.length > 0 ? "lg:order-3" : "lg:order-4"} lg:row-span-3`}
      >
      <OrderSummary {...summary} className="max-lg:hidden" />
      {shortfalls.length > 0 && (
        <div className="flex flex-col gap-2" role="status">
          {shortfalls.map((note) => (
            <p key={note} className="text-urgent">
              {note}
            </p>
          ))}
          <Link href="/cart" className="inline-flex min-h-control items-center underline">
            Back to the cart
          </Link>
        </div>
      )}

      {/* A role="alert" already on the page can go unannounced, so the paragraph mounts with the refusal. */}
      {error && (
        <Message tone="error" className="animate-rise">
          {error}
        </Message>
      )}

      <Button
        type="submit"
        size="md"
        variant={!blocked && !incomplete ? "primary" : "muted"}
        disabled={blocked}
        className="max-sm:hidden"
      >
        {pending ? (
          <span className="inline-flex items-center gap-2">
            <Spinner className="size-4" />
            Taking you to payment…
          </span>
        ) : (
          <span className="inline-flex items-center gap-2">
            <IconLock aria-hidden className="size-4" />
            Pay for {count} {count === 1 ? "cookie" : "cookies"}
          </span>
        )}
      </Button>

      <p className="text-sm text-tertiary">No refunds or cancellations.</p>

      {stampCard("max-lg:hidden")}

      </div>

      <PayBar count={count} total={total} ready={!blocked && !incomplete} blocked={blocked} pending={pending} />
    </form>
  );
}
