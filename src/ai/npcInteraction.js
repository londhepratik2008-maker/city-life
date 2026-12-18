/**
 * npcInteraction — reaction-first conversation state machine (Phase A3).
 *
 * Pure logic, no DOM: Game feeds it a snapshot every frame and renders
 * the callbacks through src/ui/npcPanel.js. Flow:
 *
 *   idle ──(proximity + cooldown)──► reacting ──(AI/local line)──► open
 *     ▲                                                           │
 *     │                              player presses [G] ──► input open
 *     │                              player sends one line ──► thinking ──► open (reply)
 *     └────────── panel fade / walk away (goodbye) / ends_conversation ◄──┘
 *
 * The instant local reaction (emote + NPC turns to the player) fires
 * synchronously at trigger time, BEFORE any network call.
 */
import { nearestMainNpc } from './npcProximity.js';
import { getAmbientLine } from '../npcs/NpcCatalog.js';

export const NpcInteractionState = Object.freeze({
  IDLE: 'idle',
  REACTING: 'reacting', // instant emote shown, AI line in flight
  OPEN: 'open', // panel shows the current line, [G] hint visible
  INPUT: 'input', // player is typing their one line
  THINKING: 'thinking', // reply in flight
});

export class NpcInteractionController {
  constructor({ service, memory, hooks = {}, tileSize = 32 } = {}) {
    this.service = service;
    this.memory = memory;
    this.hooks = hooks; // onInstantEmote(ped,profile), onShow({ped,profile,reply,phase}), onClose(reason), onGoodbye(...)
    this.tileSize = tileSize;
    this.state = NpcInteractionState.IDLE;
    this.current = null; // { ped, profile, reply }
    this._generation = 0; // stale async reply guard
  }

  get isOpen() { return this.state !== NpcInteractionState.IDLE; }
  get isInputOpen() { return this.state === NpcInteractionState.INPUT; }

  /**
   * Per-frame tick. snapshot: { playerX, playerY, onFoot, speed, peds,
   * context } where context is buildNpcContext() output for this frame.
   */
  update(snapshot) {
    const { playerX, playerY, onFoot, speed, peds, context } = snapshot;
    if (this.state === NpcInteractionState.IDLE) {
      const hit = nearestMainNpc(playerX, playerY, peds, { onFoot, speed, tileSize: this.tileSize });
      if (hit && this.service.reactionReady(hit.profile.id)) {
        void this._trigger(hit, context);
      }
      return;
    }
    // Open/thinking/input: walking away ends the encounter.
    if (this.current?.ped) {
      const near = nearestMainNpc(playerX, playerY, [this.current.ped], {
        onFoot, speed, tileSize: this.tileSize, radiusTiles: 6,
      });
      if (!near && this.state !== NpcInteractionState.THINKING) {
        this._goodbyeAndClose();
      }
    }
  }

  async _trigger(hit, context) {
    const { ped, profile } = hit;
    const gen = ++this._generation;
    this.state = NpcInteractionState.REACTING;
    this.current = { ped, profile, reply: null };
    this.service.markReaction(profile.id);
    if (this.memory) this.memory.recordMeeting(profile.id);
    // 1) Instant local reaction first: emote bubble + face the player.
    this.hooks.onInstantEmote?.(ped, profile);
    // 2) Then the AI (or fallback) reaction line.
    let reply = null;
    try {
      reply = await this.service.reaction(profile.id, profile, context);
    } catch { reply = null; }
    if (gen !== this._generation || this.state !== NpcInteractionState.REACTING) return; // superseded/closed
    if (!reply) {
      reply = {
        line: getAmbientLine(profile.personality, { wantedLevel: context?.wantedLevel || 0, isNight: context?.timeOfDay === 'night' }),
        mood: 'neutral', emote: 'neutral', trust_delta: 0, memory_note: '', ends_conversation: false, source: 'fallback',
      };
    }
    this.current.reply = reply;
    this.state = NpcInteractionState.OPEN;
    if (this.memory) {
      this.memory.pushHistory(profile.id, 'npc', reply.line);
      this.memory.setMood(profile.id, reply.mood);
      this.memory.adjustTrust(profile.id, reply.trust_delta || 0);
      if (reply.memory_note) this.memory.addNote(profile.id, reply.memory_note);
    }
    ped.aiMood = reply.mood;
    ped.aiEmote = reply.emote;
    this.hooks.onShow?.({ ped, profile, reply, phase: 'reaction' });
  }

  /** Player pressed [G]: open the one-line input (panel renders it). */
  requestRespond() {
    if (this.state !== NpcInteractionState.OPEN || !this.current) return false;
    this.state = NpcInteractionState.INPUT;
    this.hooks.onInputOpen?.(this.current);
    return true;
  }

  /** Player sent their one line (Enter). Async reply lands via onShow. */
  async respond(playerText) {
    const text = String(playerText || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!text || !this.current || this.state !== NpcInteractionState.INPUT) return null;
    const { ped, profile } = this.current;
    const gen = this._generation;
    this.state = NpcInteractionState.THINKING;
    this.hooks.onThinking?.(this.current);
    let reply = null;
    try {
      // Context is refreshed by Game into hooks.getContext() when wired;
      // the service itself snapshots memory (player line included).
      const context = this.hooks.getContext ? this.hooks.getContext() : {};
      reply = await this.service.reply(profile.id, profile, text, context);
    } catch { reply = null; }
    if (gen !== this._generation) return null;
    if (!reply) {
      reply = this.service.fallbackReply(profile.personality, {}, 'neutral');
    }
    this.current.reply = reply;
    ped.aiMood = reply.mood;
    ped.aiEmote = reply.emote;
    if (reply.ends_conversation) {
      this.state = NpcInteractionState.OPEN;
      this.hooks.onShow?.({ ped, profile, reply, phase: 'reply' });
      this.close('ended');
      return reply;
    }
    this.state = NpcInteractionState.OPEN;
    this.hooks.onShow?.({ ped, profile, reply, phase: 'reply' });
    return reply;
  }

  /** Player cancelled the input (Esc): back to the [G] hint state. */
  cancelInput() {
    if (this.state === NpcInteractionState.INPUT) this.state = NpcInteractionState.OPEN;
  }

  /** Close the panel (fade timeout, goodbye, ends_conversation, manual). */
  close(reason = 'closed') {
    if (this.state === NpcInteractionState.IDLE) return;
    this._generation++; // invalidate in-flight replies
    this.state = NpcInteractionState.IDLE;
    const current = this.current;
    this.current = null;
    if (current?.ped) { current.ped.aiEmote = null; }
    this.hooks.onClose?.(reason, current);
  }

  _goodbyeAndClose() {
    const { ped, profile } = this.current;
    const line = this.hooks.getGoodbyeLine
      ? this.hooks.getGoodbyeLine(profile)
      : getAmbientLine(profile.personality, {});
    this.hooks.onGoodbye?.({ ped, profile, line });
    this.close('walked-away');
  }
}
