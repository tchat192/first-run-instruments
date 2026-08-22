/**
 * judge.ts — the second layer: a model decides MEANING for rows that passed
 * the deterministic checks. Pluggable so tests run without a key.
 *
 *   (claim, page text) ──▶ Judge.judge() ──▶ { verdict, supporting_span, reasoning, confidence }
 *         AnthropicJudge: @anthropic-ai/sdk messages.parse + zod output format
 *         FakeJudge:      scripted answers (tests, disagreement cases)
 */

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { JUDGE_PROMPT_VERSION, JUDGE_SYSTEM, judgeUserMessage } from "./rubric/prompt.js";

export const JudgeOutput = z.object({
  verdict: z.enum(["supported", "partial", "unsupported", "contradicted"]),
  supporting_span: z.string().max(300).nullable(),
  reasoning: z.string(),
  confidence: z.number().min(0).max(1),
});
export type JudgeOutput = z.infer<typeof JudgeOutput>;

export interface JudgeInput {
  entity: string | null;
  claim: string;
  url: string;
  pageText: string;
}
export interface JudgeResult extends JudgeOutput {
  judge: string; // e.g. "anthropic:claude-opus-5@2026-08-22.1" or "fake"
}
export interface Judge {
  judge(input: JudgeInput): Promise<JudgeResult>;
}

export class JudgeError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
    this.name = "JudgeError";
  }
}

export interface AnthropicJudgeOptions {
  model?: string; // default claude-opus-5
  maxTokens?: number; // default 1024 — the output is a small JSON object
  client?: Anthropic;
}

export class AnthropicJudge implements Judge {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly maxTokens: number;
  constructor(o: AnthropicJudgeOptions = {}) {
    this.client = o.client ?? new Anthropic();
    this.model = o.model ?? "claude-opus-5";
    this.maxTokens = o.maxTokens ?? 1024;
  }
  async judge(input: JudgeInput): Promise<JudgeResult> {
    if (!input.claim || input.claim.trim().length === 0) throw new JudgeError("judge: empty claim");
    if (!input.pageText || input.pageText.trim().length === 0) throw new JudgeError("judge: empty page text");
    try {
      const res = await this.client.messages.parse({
        model: this.model,
        max_tokens: this.maxTokens,
        system: [{ type: "text", text: JUDGE_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: judgeUserMessage(input) }],
        output_config: { format: zodOutputFormat(JudgeOutput) },
      });
      if (res.stop_reason === "refusal") throw new JudgeError("judge: model refused");
      const out = res.parsed_output;
      if (!out) throw new JudgeError("judge: could not parse model output");
      return { ...out, judge: `anthropic:${this.model}@${JUDGE_PROMPT_VERSION}` };
    } catch (e) {
      if (e instanceof JudgeError) throw e;
      if (e instanceof Anthropic.AuthenticationError) throw new JudgeError("judge: invalid or missing ANTHROPIC_API_KEY", e);
      if (e instanceof Anthropic.RateLimitError) throw new JudgeError("judge: rate limited — rerun later or lower concurrency", e);
      if (e instanceof Anthropic.APIError) throw new JudgeError(`judge: API error ${e.status ?? ""} ${e.message}`, e);
      throw new JudgeError(`judge: ${(e as Error).message}`, e);
    }
  }
}

/** Scripted judge for tests: answers by claim substring, else a default. */
export class FakeJudge implements Judge {
  readonly calls: JudgeInput[] = [];
  constructor(private readonly script: Array<{ claimIncludes: string; answer: JudgeOutput }>, private readonly fallback: JudgeOutput = { verdict: "unsupported", supporting_span: null, reasoning: "fake default", confidence: 0.5 }) {}
  async judge(input: JudgeInput): Promise<JudgeResult> {
    this.calls.push(input);
    const hit = this.script.find((s) => input.claim.includes(s.claimIncludes));
    return { ...(hit ? hit.answer : this.fallback), judge: "fake" };
  }
}
