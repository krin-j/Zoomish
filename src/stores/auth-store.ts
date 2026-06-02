import { Store } from '@tanstack/react-store';

type AuthState = {
  isUnlocked: boolean;
  username: string;
};

const storageKey = 'chat-room-auth';
const activeUsernamesKey = 'chat-room-active-usernames';

function readActiveUsernames() {
  const storedValue = window.localStorage.getItem(activeUsernamesKey);

  if (!storedValue) {
    return [];
  }

  try {
    const parsedValue = JSON.parse(storedValue);
    return Array.isArray(parsedValue) ? parsedValue.filter(Boolean) : [];
  } catch {
    return [];
  }
}

function writeActiveUsernames(usernames: string[]) {
  window.localStorage.setItem(activeUsernamesKey, JSON.stringify(usernames));
}

function normalizeUsername(username: string) {
  return username.trim().replace(/\s+/g, ' ');
}

function loadInitialState(): AuthState {
  const storedValue = window.localStorage.getItem(storageKey);
  let storedState: Partial<AuthState> | null = null;

  try {
    storedState = storedValue ? JSON.parse(storedValue) : null;
  } catch {
    storedState = storedValue === 'unlocked' ? { isUnlocked: true } : null;
  }

  return {
    isUnlocked: storedState?.isUnlocked === true,
    username: typeof storedState?.username === 'string' ? storedState.username : '',
  };
}

export const authStore = new Store<AuthState>(loadInitialState());

authStore.subscribe(() => {
  if (authStore.state.isUnlocked) {
    window.localStorage.setItem(storageKey, JSON.stringify(authStore.state));
    return;
  }

  window.localStorage.removeItem(storageKey);
});

export const authActions = {
  unlock(username: string) {
    const normalizedUsername = normalizeUsername(username);
    const activeUsernames = readActiveUsernames();
    const usernameExists = activeUsernames.some(
      (activeUsername) => activeUsername.toLowerCase() === normalizedUsername.toLowerCase(),
    );

    if (usernameExists) {
      return false;
    }

    writeActiveUsernames([...activeUsernames, normalizedUsername]);
    authStore.setState(() => ({ isUnlocked: true, username: normalizedUsername }));
    return true;
  },
  lock() {
    const activeUsernames = readActiveUsernames().filter(
      (activeUsername) =>
        activeUsername.toLowerCase() !== authStore.state.username.toLowerCase(),
    );

    writeActiveUsernames(activeUsernames);
    authStore.setState(() => ({ isUnlocked: false, username: '' }));
  },
};
