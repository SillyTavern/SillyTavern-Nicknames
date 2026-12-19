/**
 * Uses nicknames for the speaker names in text completion prompts.
 * Those are added by SillyTavern directly, without any macro, so the macro overrides don't reach them.
 */

import { main_api, name1, substituteParams, eventSource, event_types } from '../../../../../script.js';
import { selected_group, groups } from '../../../../group-chats.js';
import { power_user } from '../../../../power-user.js';
import { escapeRegex } from '../../../../utils.js';
import { getContext } from '/scripts/st-context.js';
import { getUserNickname, getNicknameForCharAvatar, nicknameSettings } from './nicknames.js';

const INSTRUCT_SEQUENCES = Object.freeze([
    'input_sequence',
    'first_input_sequence',
    'last_input_sequence',
    'output_sequence',
    'first_output_sequence',
    'last_output_sequence',
]);

/**
 * Collects the original names of everyone in the current chat that has a nickname.
 * @returns {Map<string, string>} Original name -> nickname
 */
function getSpeakerNicknames() {
    const { characters, characterId } = getContext();
    const avatars = selected_group
        ? groups.find(x => x.id === selected_group)?.members ?? []
        : [characters[characterId]?.avatar];

    /** @type {Map<string, string>} */
    const nicknames = new Map();
    for (const avatar of avatars) {
        const name = characters.find(x => x.avatar === avatar)?.name;
        const nickname = avatar && getNicknameForCharAvatar(avatar).name;
        if (name && nickname && name !== nickname) nicknames.set(name, nickname);
    }

    const userNickname = getUserNickname().name;
    if (name1 && userNickname && name1 !== userNickname) nicknames.set(name1, userNickname);

    return nicknames;
}

/**
 * Replaces the speaker names in a finished prompt or a stop string. Only touches names where SillyTavern puts them:
 * as "Name:" at the start of a line or right after an instruct sequence, and as {{name}} inside of a sequence.
 * @param {string} text
 * @param {Map<string, string>} nicknames - Original name -> nickname
 * @returns {string}
 */
function replaceSpeakerNames(text, nicknames) {
    // What comes right before and right after a speaker name
    const positions = [{ before: '(?:^|\\n)', after: ':' }];

    if (power_user.instruct.enabled) {
        for (const key of INSTRUCT_SEQUENCES) {
            const sequence = power_user.instruct[key];
            if (!sequence?.trim()) continue;

            const parts = sequence.split(/{{name}}/i).map(part => escapeRegex(substituteParams(part)));
            positions.push({ before: `${parts.at(-1)}[ \\t]*`, after: ':' });
            for (let i = 0; i < parts.length - 1; i++) {
                if (parts[i].trim()) positions.push({ before: parts[i], after: parts[i + 1] });
            }
        }
    }

    const names = [...nicknames.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join('|');
    const pattern = positions.map(({ before, after }) => `(?<=${before})(?:${names})(?=${after})`).join('|');
    return text.replace(new RegExp(pattern, 'g'), name => nicknames.get(name) ?? name);
}

/**
 * Registers the event listeners that apply nicknames to text completion prompts.
 */
export function registerPromptEventListeners() {
    eventSource.on(event_types.GENERATE_AFTER_COMBINE_PROMPTS, (/** @type {{ prompt: string }} */ data) => {
        if (!nicknameSettings.useForMacros || main_api === 'openai' || !data?.prompt) return;

        const nicknames = getSpeakerNicknames();
        if (nicknames.size) data.prompt = replaceSpeakerNames(data.prompt, nicknames);
    });

    // The names are also used to stop the AI from writing for others, so these have to match the prompt
    eventSource.on(event_types.GENERATE_AFTER_DATA, (/** @type {Record<string, any>} */ data) => {
        if (!nicknameSettings.useForMacros || main_api === 'openai' || !data) return;

        const nicknames = getSpeakerNicknames();
        if (!nicknames.size) return;

        for (const key of ['stop', 'stopping_strings', 'stop_sequence']) {
            if (Array.isArray(data[key])) data[key] = data[key].map(x => replaceSpeakerNames(x, nicknames));
        }
    });
}
