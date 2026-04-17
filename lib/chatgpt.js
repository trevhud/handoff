/**
 * ChatGPT session reader
 * Reads sessions saved by ChatGPT via the save_session tool
 */

const { toDisplayPath } = require('./utils');
const { findLatestSession, readSessionFile } = require('./external-save');

const RESOURCE_URI = 'handoff://chatgpt-last-session';
const CLI_TYPE = 'chatgpt';

/**
 * Read the latest ChatGPT session
 */
function readSession() {
  const sessionFile = findLatestSession(CLI_TYPE);

  if (!sessionFile) {
    return {
      placeholder: true,
      text: 'No ChatGPT session found.\n\nTo save a ChatGPT session, ask ChatGPT to "save context for handoff" or "dump session for Claude".',
      uri: RESOURCE_URI,
    };
  }

  const result = readSessionFile(sessionFile);
  if (result.error) {
    return {
      placeholder: true,
      text: result.error,
      uri: RESOURCE_URI,
    };
  }

  const savedTime = result.metadata.saved || 'unknown';
  const project = result.metadata.project || 'unknown';

  return {
    uri: RESOURCE_URI,
    mimeType: 'text/markdown',
    name: 'handoff – ChatGPT last session',
    description: 'Latest ChatGPT session saved for handoff',
    text: [
      '# ChatGPT: latest saved session',
      '',
      '### Handoff Prompt',
      'You are picking up the same task where ChatGPT left off. Use the conversation below as prior context and continue naturally without repeating steps unless needed.',
      '',
      `Source file: \`${toDisplayPath(sessionFile)}\``,
      `Saved: ${savedTime}`,
      `Project: ${project}`,
      '',
      '---',
      '',
      result.content,
    ].join('\n'),
  };
}

/**
 * Read ChatGPT session from a specific folder
 */
function readSessionFromFolder(folderPath) {
  const sessionFile = findLatestSession(CLI_TYPE, folderPath);

  if (!sessionFile) {
    return {
      error: `No ChatGPT session found for folder: ${folderPath}`,
    };
  }

  const result = readSessionFile(sessionFile);
  if (result.error) {
    return { error: result.error };
  }

  const savedTime = result.metadata.saved || 'unknown';

  return {
    uri: RESOURCE_URI,
    mimeType: 'text/markdown',
    name: 'handoff – ChatGPT last session',
    description: 'Latest ChatGPT session saved for handoff',
    text: [
      '# ChatGPT: latest saved session',
      '',
      '### Handoff Prompt',
      'You are picking up the same task where ChatGPT left off. Use the conversation below as prior context and continue naturally without repeating steps unless needed.',
      '',
      `Source file: \`${toDisplayPath(sessionFile)}\``,
      `Saved: ${savedTime}`,
      '',
      '---',
      '',
      result.content,
    ].join('\n'),
  };
}

module.exports = {
  RESOURCE_URI,
  readSession,
  readSessionFromFolder,
};
