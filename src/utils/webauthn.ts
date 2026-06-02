export function getPasskeyRP(c?: any) {
  const proto = process.env.NODE_ENV === "production" ? "https" : "http";
  const host = process.env.PUBLIC_HOST || `localhost:${process.env.PORT || 3000}`;
  const rpID = host.split(":")[0]; // strip port — RP ID is hostname only
  const origin = `${proto}://${host}`;
  return { rpID, origin };
}
