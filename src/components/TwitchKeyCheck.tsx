import { useState, type ReactNode } from 'react';
import { Check, ExternalLink, FilePlus2, FolderOpen, KeyRound, LoaderCircle, X } from 'lucide-react';
import type { Meta } from '../types';

const TWITCH_APPS_URL = 'https://dev.twitch.tv/console/apps';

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

interface HelpStatus {
  tone: 'success' | 'info' | 'error';
  text: string;
}

interface TwitchKeyCheckProps {
  meta: Meta;
  id?: string;
  tabIndex?: number;
  onRefreshMeta?: () => Promise<void> | void;
}

export function TwitchKeyCheck({ meta, id, tabIndex, onRefreshMeta }: TwitchKeyCheckProps) {
  const showConfig = meta.desktop;
  const [localFileFound, setLocalFileFound] = useState(false);
  const [createdSample, setCreatedSample] = useState(false);
  const [helpBusy, setHelpBusy] = useState<'folder' | 'sample' | null>(null);
  const [helpStatus, setHelpStatus] = useState<HelpStatus | null>(null);
  const configFound = Boolean(meta.configFileFound || localFileFound);
  const clientIdRead = meta.twitchClientIdRead ?? meta.twitchConfigured;
  const clientSecretRead = meta.twitchClientSecretRead ?? meta.twitchConfigured;
  const keysReady = clientIdRead && clientSecretRead;
  let note: ReactNode = null;

  if (!keysReady) {
    if (createdSample) {
      note = meta.configFile ? (
        <>
          Sample config.env created. Add both keys in <code>{meta.configFile}</code>, save it, then restart Hanging Out.
        </>
      ) : (
        'Sample config.env created. Add both keys, save it, then restart Hanging Out.'
      );
    } else if (localFileFound && !meta.configFileFound) {
      note = meta.configFile ? (
        <>
          config.env is in the config folder. Add both keys in <code>{meta.configFile}</code>, save it, then restart
          Hanging Out.
        </>
      ) : (
        'config.env is in the config folder. Add both keys, save it, then restart Hanging Out.'
      );
    } else if (showConfig && !configFound) {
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

  const openConfigFolder = async () => {
    if (typeof window === 'undefined' || typeof window.desktop?.openConfigFolder !== 'function') {
      setHelpStatus({ tone: 'error', text: 'Open the config folder in the desktop app.' });
      return;
    }
    setHelpBusy('folder');
    setHelpStatus(null);
    try {
      const result = await window.desktop.openConfigFolder();
      if (!result?.ok) {
        setHelpStatus({ tone: 'error', text: result?.error || 'Could not open the config folder. Try again.' });
      }
    } catch {
      setHelpStatus({ tone: 'error', text: 'Could not open the config folder. Try again.' });
    } finally {
      setHelpBusy(null);
    }
  };

  const createSampleFile = async () => {
    if (typeof window === 'undefined' || typeof window.desktop?.createSampleConfig !== 'function') {
      setHelpStatus({ tone: 'error', text: 'Create the sample file in the desktop app.' });
      return;
    }
    setHelpBusy('sample');
    setHelpStatus(null);
    try {
      const result = await window.desktop.createSampleConfig();
      if (!result?.ok) {
        setHelpStatus({ tone: 'error', text: result?.error || 'Could not create the sample file. Try again.' });
        return;
      }
      setLocalFileFound(true);
      if (result.created) {
        setCreatedSample(true);
        setHelpStatus({ tone: 'success', text: 'Sample config.env created.' });
      } else {
        setHelpStatus({ tone: 'info', text: 'config.env already exists. Add your keys in that file.' });
      }
      try {
        await onRefreshMeta?.();
      } catch {
        // The local state already shows the file as found; the next open checks again.
      }
    } catch {
      setHelpStatus({ tone: 'error', text: 'Could not create the sample file. Try again.' });
    } finally {
      setHelpBusy(null);
    }
  };

  const openTwitchApps = () => {
    if (typeof window === 'undefined' || typeof window.desktop?.openExternal !== 'function') {
      setHelpStatus({ tone: 'error', text: 'Open dev.twitch.tv/console/apps in your browser.' });
      return;
    }
    setHelpStatus(null);
    window.desktop.openExternal(TWITCH_APPS_URL);
  };

  return (
    <section className="key-check" id={id} tabIndex={tabIndex} aria-label="Twitch key check">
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
      {showConfig && !keysReady && (
        <div className="key-check-help">
          <p className="key-check-help-text">
            Get both keys from your app on the Twitch Developer site. Paste them into config.env, save the file, then
            restart Hanging Out.
          </p>
          <div className="key-check-actions">
            <button
              type="button"
              className="key-check-btn"
              onClick={() => void openConfigFolder()}
              disabled={helpBusy !== null}
            >
              {helpBusy === 'folder' ? (
                <LoaderCircle size={13} className="spin" aria-hidden="true" />
              ) : (
                <FolderOpen size={13} aria-hidden="true" />
              )}
              Open config folder
            </button>
            {!configFound && (
              <button
                type="button"
                className="key-check-btn"
                onClick={() => void createSampleFile()}
                disabled={helpBusy !== null}
              >
                {helpBusy === 'sample' ? (
                  <LoaderCircle size={13} className="spin" aria-hidden="true" />
                ) : (
                  <FilePlus2 size={13} aria-hidden="true" />
                )}
                Create sample file
              </button>
            )}
            <button type="button" className="key-check-btn" onClick={openTwitchApps} disabled={helpBusy !== null}>
              <ExternalLink size={13} aria-hidden="true" />
              Twitch apps page
            </button>
          </div>
          {helpStatus && (
            <p className={`key-check-help-status is-${helpStatus.tone}`} role="status">
              {helpStatus.text}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
