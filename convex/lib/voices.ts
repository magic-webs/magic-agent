export const VOICE_SPEECH_MODEL = "elevenlabs/eleven-flash-v2.5";
export const VOICE_TRANSCRIPTION_MODEL = "elevenlabs/scribe-v2";

export const MAX_VOICE_NOTE_BYTES = 4 * 1024 * 1024;
export const MAX_SPOKEN_CHARS = 1500;

export const GENIE_VOICE_ID = "cgSgspJ2msm6clMCkdW9";
export const GENIE_FREE_VOICE_SECONDS = 30 * 60;

export type GenieSpeed = "slow" | "normal" | "fast";

export const GENIE_SPEEDS: Record<GenieSpeed, number> = { slow: 0.85, normal: 1, fast: 1.15 };

export const GENIE_PREVIEW_LINE = "Hi, I'm Genie. Ask me anything about your workspace, and I'll take care of it.";

export type Voice = { id: string; name: string; gender: "female" | "male"; accent: string };

export const VOICES: Voice[] = [
  { id: "gHu9GtaHOXcSqFTK06ux", name: "Anjali", gender: "female", accent: "Indian, cheerful" },
  { id: "OtEfb2LVzIE45wdYe54M", name: "Zara", gender: "female", accent: "Indian, soft" },
  { id: "diwmCoikrXSjiTKbIHz9", name: "Devi", gender: "female", accent: "Indian, patient" },
  { id: "mg9npuuaf8WJphS6E0Rt", name: "Aisha", gender: "female", accent: "Indian, affectionate" },
  { id: "DpnM70iDHNHZ0Mguv6GJ", name: "Saavi", gender: "female", accent: "Indian, empathetic" },
  { id: "1qEiC6qsybMkmnNdVMbK", name: "Monika", gender: "female", accent: "Indian, calm" },
  { id: "broqrJkktxd1CclKTudW", name: "Anika", gender: "female", accent: "Indian, professional" },
  { id: "mActWQg9kibLro6Z2ouY", name: "Riya", gender: "female", accent: "Indian, crisp" },
  { id: "xoV6iGVuOGYHLWjXhVC7", name: "Muskaan", gender: "female", accent: "Indian, inviting" },
  { id: "Y6nOpHQlW4lnf9GRRc8f", name: "Adarsh", gender: "male", accent: "Indian, friendly" },
  { id: "zT03pEAEi0VHKciJODfn", name: "Raju", gender: "male", accent: "Indian, warm" },
  { id: "7qBNUtXRGP0jPi0H4r8k", name: "Bunty", gender: "male", accent: "Indian, fun" },
  { id: "FmBhnvP58BK0vz65OOj7", name: "Viraj", gender: "male", accent: "Indian, energetic" },
  { id: "ypnkIsDASPgHZuanrF0q", name: "Rudra", gender: "male", accent: "Indian, calm" },
  { id: "DQuoFsZ3oda1diTerwpq", name: "Aaditya", gender: "male", accent: "Indian, conversational" },
  { id: "Qxb5zQvEo3DYQK2HNnXm", name: "Kunal", gender: "male", accent: "Indian, encouraging" },
  { id: "XNJDyPyJ8r4J7de0WJwB", name: "Sudhir", gender: "male", accent: "Indian, expressive" },
  { id: "zs7UfyHqCCmny7uTxCYi", name: "Ruhaan", gender: "male", accent: "Indian, confident" },
  { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel", gender: "female", accent: "American, calm" },
  { id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura", gender: "female", accent: "American, upbeat" },
  { id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice", gender: "female", accent: "British, clear" },
  { id: "XrExE9yKIg1WjnnlVkGX", name: "Matilda", gender: "female", accent: "American, warm" },
  { id: "cgSgspJ2msm6clMCkdW9", name: "Jessica", gender: "female", accent: "American, friendly" },
  { id: "pFZP5JQG7iQjIQuC4Bku", name: "Lily", gender: "female", accent: "British, soft" },
  { id: "JBFqnCBsd6RMkjVDRZzb", name: "George", gender: "male", accent: "British, warm" },
  { id: "nPczCjzI2devNBz1zQrb", name: "Brian", gender: "male", accent: "American, deep" },
  { id: "onwK4e9ZLuTAKqWW03F9", name: "Daniel", gender: "male", accent: "British, steady" },
  { id: "cjVigY5qzO86Huf0OWal", name: "Eric", gender: "male", accent: "American, smooth" },
  { id: "iP95p4xoKVk53GoZ742B", name: "Chris", gender: "male", accent: "American, casual" },
  { id: "bIHbv24MWmeRgasZH58o", name: "Will", gender: "male", accent: "American, friendly" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam", gender: "male", accent: "American, young" },
];

export function isVoiceId(id: string): boolean {
  return VOICES.some((voice) => voice.id === id);
}

export function voiceIdFor(agent: { voiceId?: string; gender?: "male" | "female" }): string {
  if (agent.voiceId && isVoiceId(agent.voiceId)) return agent.voiceId;
  return agent.gender === "male" ? "JBFqnCBsd6RMkjVDRZzb" : "21m00Tcm4TlvDq8ikWAM";
}

export const MP3_BYTES_PER_SECOND = 16_000;

export function approvalLine(change: string, waiting: number): string {
  const more = waiting > 1 ? ` and ${waiting - 1} more ${waiting === 2 ? "change" : "changes"}` : "";
  const what = change.replace(/[.\s]+$/, "");
  return `I need your go-ahead to ${what.charAt(0).toLowerCase()}${what.slice(1)}${more}. Say yes to go ahead, or no to skip.`;
}

export function spokenText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "the link")
    .replace(/[*_`#>~|]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SPOKEN_CHARS);
}
