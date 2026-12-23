// No internet, no accounts: everyone in the room comes with the name on their own phone, and nothing is saved anywhere.
export const accountsOn = false, savingOn = false;
export const NEEDS_ACCOUNT = { ok: false };
export const signIn = async () => NEEDS_ACCOUNT;
export const letIn = () => {}, startSaving = () => {}, saveNow = async () => {};
export const entered = () => {}, left = () => {}, said = () => {}, reacted = () => {}, unsaid = () => {}, played = () => {}, ended = () => {}, report = () => {};
