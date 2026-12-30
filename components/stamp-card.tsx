import Image from "next/image";
import type { ReactNode } from "react";

import { Card } from "@/components/ui/card";
import { CARD_SIZE } from "@/lib/money";
import type { StampCard as Stamps } from "@/lib/orders";

function progress(stamps: number, adding: number): string {
  const total = stamps + adding;
  const left = CARD_SIZE - total;
  if (stamps >= CARD_SIZE) return "Your free cookie is ready. Pick a flavor at your next checkout.";
  if (left <= 0) return "This order fills your card. Your free cookie is ready at your next checkout.";
  const more = `${left} more ${left === 1 ? "cookie" : "cookies"}`;
  return adding > 0
    ? `This order adds ${adding}. Then it's ${more} to a free one.`
    : `${more} and your next one is free. Every cookie you buy is a stamp.`;
}

// Each stamp is the cookie that earned it, so the card fills with what was bought. The
// cookies in the cart show faded: they are not stamps until the order is paid for.
export function StampCard({
  stamps,
  photos,
  adding = [],
  title = "Your stamp card",
  className = "",
  children,
}: Stamps & {
  adding?: (string | null)[];
  title?: string;
  className?: string;
  children?: ReactNode;
}) {
  const slots = [...photos, ...adding].slice(0, CARD_SIZE);
  const full = stamps >= CARD_SIZE;

  return (
    <Card title={title} className={className}>
      <ul aria-hidden className="grid grid-cols-5 gap-2 sm:gap-3">
        {Array.from({ length: CARD_SIZE }, (_, slot) => (
          <li
            key={slot}
            className={`relative aspect-square rounded-pill border-2 border-dashed ${
              slot < photos.length ? "border-transparent" : "border-default"
            }`}
          >
            {slot < slots.length && (
              <Image
                src={slots[slot] ?? "/flavors/chocolate-chip.webp"}
                alt=""
                width={200}
                height={200}
                className={`cookie-cutout size-full object-contain ${
                  slot < photos.length ? "animate-rise" : "opacity-50"
                }`}
              />
            )}
          </li>
        ))}
      </ul>
      <p className={`mt-4 font-semibold ${full ? "text-success" : ""}`}>
        {Math.min(stamps, CARD_SIZE)} of {CARD_SIZE} stamps
      </p>
      <p className="mt-1 text-sm text-secondary">
        {progress(stamps, adding.length)}
        {stamps > CARD_SIZE && ` ${stamps - CARD_SIZE} more already on your next card.`}
      </p>
      {children && <div className="mt-4">{children}</div>}
    </Card>
  );
}
