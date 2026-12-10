export function farcasterComposeUrl(text: string, url: string) {
  const composer = new URL("https://farcaster.xyz/~/compose");
  composer.searchParams.set("text", text);
  composer.searchParams.set("embeds[]", url);
  return composer.href;
}
