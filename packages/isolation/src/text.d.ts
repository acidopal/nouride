/**
 * A template in `root/set/`, imported as its text (`with { type: "text" }`): Bun reads the file at build time, so a
 * compiled binary carries the text and needs no file beside it.
 */
declare module "*.in" {
  const text: string;
  export default text;
}
