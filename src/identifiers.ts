export const extensionId = "inaku-gyan.profile-combination";
export const isExtension = (s: unknown): s is string =>
  typeof s === "string" && /^[a-z\d][\w-]*\.[a-z\d][\w-]*$/i.test(s);

export function setting(key: string) {
  return key.startsWith("[");
}
