// Phase A: server PERSONAS must match src/ai/npcProfiles.js MAIN_NPCS.
// The server keeps a minimal persona copy for prompt building; the client
// holds the full profile. The two must stay in sync on id, name, role,
// baselineMood, speakingStyle and secret.
import { PERSONAS } from '../server/server.mjs';

const base = new URL('../src/', import.meta.url).href;
const { MAIN_NPCS } = await import(base + 'ai/npcProfiles.js');

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) failures++;
};

const byId = new Map(MAIN_NPCS.map((p) => [p.id, p]));

// Same set of NPCs
check('personas: same 5 NPC ids',
  Object.keys(PERSONAS).sort().join(',') === MAIN_NPCS.map((p) => p.id).sort().join(','),
  `server=${Object.keys(PERSONAS).sort().join(',')} client=${MAIN_NPCS.map((p) => p.id).sort().join(',')}`);

// Each field matches
for (const [id, serverPersona] of Object.entries(PERSONAS)) {
  const client = byId.get(id);
  if (!client) continue;

  check(`personas:${id} name matches`,
    serverPersona.name === client.name, `server=${serverPersona.name} client=${client.name}`);
  check(`personas:${id} role matches`,
    serverPersona.role === client.role, `server=${serverPersona.role} client=${client.role}`);
  check(`personas:${id} baselineMood matches`,
    serverPersona.baselineMood === client.baselineMood, `server=${serverPersona.baselineMood} client=${client.baselineMood}`);
  check(`personas:${id} speakingStyle matches`,
    serverPersona.speakingStyle === client.speakingStyle,
    `server=${serverPersona.speakingStyle} client=${client.speakingStyle}`);
  check(`personas:${id} secret matches`,
    serverPersona.secret === client.secret, `server=${serverPersona.secret} client=${client.secret}`);
}

console.log(failures === 0 ? '\nAI NPC PERSONAS TEST PASS' : `\nAI NPC PERSONAS TEST FAIL (${failures})`);
process.exit(failures ? 1 : 0);
