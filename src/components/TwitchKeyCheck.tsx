import type { ReactNode } from 'react';
import { Check, KeyRound, X } from 'lucide-react';
import type { Meta } from '../types';

interface StatusRowProps {
  ok: boolean;
  label: string;
  okText: string;
  badText: string;
}

function StatusRow({ ok, label, okText, badText }: StatusRowProps) {
  return (
    <li className={`key-check-row ${ok ? 'is-ok' : 'is-missing'}`}>
      <span className="key-check-label">{label}</span>
      <span className="key-check-value">
        {ok ? <Check size={12} aria-hidden="true" /> : <X size={12} aria-hidden="true" />}
        {ok ? okText : badText}
      </span>
    </li>
  );
}

export function TwitchKeyCheck({ meta }: { meta: Meta }) {
  const showConfig = meta.desktop;
  const configFound = Boolean(meta.configFileFound);
  const clientIdRead = meta.twitchClientIdRead ?? meta.twitchConfigured;
  const clientSecretRead = meta.twitchClientSecretRead ?? meta.twitchConfigured;
  const keysReady = clientIdRead && clientSecretRead;
  let note: ReactNode = null;

  if (!keysReady) {
    if (showConfig && !configFound) {
      note = meta.configFile ? (
        <>
          Save both keys in <code>{meta.configFile}</code>, then restart Hanging Out.
        </>
      ) : (
        'Save both keys in config.env, then restart Hanging Out.'
      );
    } else if (showConfig) {
      note = 'Check both key names in config.env, then restart Hanging Out.';
    } else {
      note = 'Add both keys to the server environment, then restart Hanging Out.';
    }
  } else if (showConfig && !configFound) {
    note = 'Both keys came from the app environment, not config.env.';
  }

  return (
    <section className="key-check" aria-label="Twitch key check">
      <div className="key-check-head">
        <KeyRound size={13} aria-hidden="true" />
        <span>Twitch key check</span>
        <span className={`key-check-state ${keysReady ? 'is-ready' : 'is-warning'}`}>
          {keysReady ? 'Ready' : 'Check keys'}
        </span>
      </div>
      <ul className="key-check-list">
        {showConfig && <StatusRow ok={configFound} label="config.env" okText="Found" badText="Not found" />}
        <StatusRow ok={clientIdRead} label="TWITCH_CLIENT_ID" okText="Read" badText="Missing" />
        <StatusRow ok={clientSecretRead} label="TWITCH_CLIENT_SECRET" okText="Read" badText="Missing" />
      </ul>
      {note && <p className="key-check-note">{note}</p>}
    </section>
  );
}
