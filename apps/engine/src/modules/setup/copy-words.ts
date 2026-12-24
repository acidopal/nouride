/**
 * What a person is asked when one agent is to have a copy of what is another's (`agent-copies.ts`), and why a copy was
 * not made. The question says what a yes allows whole: whose, to whom, what they can do with it, what comes later with
 * no question, and what of theirs is written over.
 */

import { COPY_HOLDS, type NotCopied } from "@nouride/runtime";
import { SAY_NOTHING } from "@/commons/silence.ts";

/** "Nestor", "Nestor and Nexa", "Nestor, Nexa and Nash". */
export function listed(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The most sign-ins of one browser that a sentence names. */
const MOST_NAMED = 5;

/** Who asks, whose it is and who gets it, by the names a person knows them by. */
export interface CopyParties {
  asks: string;
  giver: string;
  receivers: readonly string[];
}

/** "sign-in to x.com (@nouride_ai)", and each of several sites in one browser: "x.com (@nouride_ai) and google.com (anna@shop.example)" */
export const signInNamed = (site: string, account: string): string => `sign-in to ${site} (${account})`;
export function sitesNamed(signIns: readonly { site: string; account: string }[]): string {
  const names = signIns.map(({ site, account }) => `${site} (${account})`);
  return listed(names.length > MOST_NAMED ? [...names.slice(0, MOST_NAMED - 1), `${names.length - MOST_NAMED + 1} more`] : names);
}

/** How the question for a sign-in opens, short of its first full stop: also what a no to it is known by. */
export function signInAsked({ asks, giver, receivers }: CopyParties, site: string, account: string): string {
  const what = signInNamed(site, account);
  return asks === giver ? `${asks} asks to give ${listed(receivers)} a copy of its ${what}` : `${asks} asks for a copy of ${giver}'s ${what}`;
}

/** The same for a file or folder of a private folder: which of the two it is, and its name in quotes, whatever it reads like. */
export function fileAsked({ asks, giver, receivers }: CopyParties, kind: "file" | "folder", place: string): string {
  const what = `a copy of the ${kind} "${place}"`;
  return asks === giver ? `${asks} asks to give ${listed(receivers)} ${what} from its private folder` : `${asks} asks for ${what} in ${giver}'s private folder`;
}

/** The end of that sentence: who else it is asked for, where the one that asks is not alone. */
export function forWhom({ asks, giver, receivers }: CopyParties): string {
  const others = receivers.filter((name) => name !== asks);
  return asks === giver || others.length === 0 ? "." : `, for itself and ${listed(others)}.`;
}

/**
 * What a sign-in allows, and that a yes lasts for it. A browser goes with all it is signed in to, and so does a login
 * saved from one: `along` is what else is written down as signed in to in that same one.
 */
export function signInMeans(receivers: readonly string[], along: readonly { site: string; account: string }[]): string {
  const can = `With it ${listed(receivers)} can do all that account can there, and wherever else that browser is signed in${along.length > 0 ? `, ${sitesNamed(along)} among them` : ""}.`;
  return `${can} After a new sign-in there at any agent that has it, the others get that one too, without asking.`;
}

/**
 * What an agent is told of a window a person signs in on that was closed, with nothing written down since: each sign-in
 * it has there that others share. The yes they have covers a new one, and which account it is the page alone says.
 */
export function windowClosedSaid(closed: readonly { place: string; site: string; account: string; others: readonly string[] }[]): string {
  const one = closed.length === 1;
  return [
    "[System event: not a message from a person. Nobody is waiting on a reply.]",
    `${one ? "The window a person signs in on was closed, and that sign-in has" : "Windows a person signs in on were closed, and those sign-ins have"} not been written down since:`,
    ...closed.map(({ place, site, account, others }) => `- ${place}, your sign-in to ${site} as ${account}. ${listed(others)} ${others.length === 1 ? "has" : "have"} it too, by a yes a person gave that covers each new one. Until you write the new one down, they have the one that ended.`),
    "",
    `Where the site's page has shown you signed in there since, call \`agent_copy\` now: the action \`keep_sign_in\`, the \`site\`, the \`account\` as that page shows it, and that \`path\`. Nobody is asked, and that call is what gives them the new one. Where you have not seen the page since, look at it with that profile first. Where nobody is signed in there, do nothing.`,
    "",
    `The person needs to hear nothing of this, unless there is something only they can do: ${SAY_NOTHING}.`,
  ].join("\n");
}

export const FILES_APART = "After that each has its own: a change in one does not reach the other.";

/** What of theirs a sign-in takes the place of: their own there, and what else that browser of theirs is signed in to. */
export function replacedSaid(names: readonly string[], along: readonly { name: string; signIns: readonly { site: string; account: string }[] }[]): string[] {
  return [
    ...(names.length > 0 ? [`The sign-in ${listed(names)} ${names.length === 1 ? "has" : "have"} there already is replaced.`] : []),
    ...along.map((one) => `${one.name} is signed in to ${sitesNamed(one.signIns)} in the browser it replaces: that goes too.`),
  ];
}

/** The same for a file or folder: what stands where it lands. */
export function writtenOver(names: readonly string[], place: string): string[] {
  return names.length > 0 ? [`What ${listed(names)} ${names.length === 1 ? "has" : "have"} at "${place}" is replaced.`] : [];
}

/** Why a copy was not made, to follow "was not copied: ". */
export function notCopiedSaid({ why, file }: NotCopied): string {
  switch (why) {
    case "missing":
      return "there is nothing there any more";
    case "exists":
      return "something is there already";
    case "too-many":
      return `it holds more than ${COPY_HOLDS.files.toLocaleString("en-US")} files`;
    case "too-large":
      return `it is larger than ${COPY_HOLDS.megabytes} MB`;
    case "unreadable":
      return `${file ?? "it"} could not be read`;
    case "unwritable":
      return `${file ?? "it"} could not be written`;
  }
}
