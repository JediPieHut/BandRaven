import Stripe from "stripe";

export const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

export const PRICE_ID =
  process.env.STRIPE_PRICE_ID_MONTHLY ||
  process.env.STRIPE_PRICE_ID ||
  "";
export const YEARLY_PRICE_ID = process.env.STRIPE_PRICE_ID_YEARLY || "";
export const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";

/** Get or create a Stripe customer for a user. */
export async function getOrCreateCustomer(
  userId: string,
  email: string,
  existingCustomerId: string | null | undefined
): Promise<string> {
  if (!stripe) throw new Error("Stripe not configured");
  if (existingCustomerId) return existingCustomerId;
  const customer = await stripe.customers.create({
    email,
    metadata: { userId },
  });
  return customer.id;
}
