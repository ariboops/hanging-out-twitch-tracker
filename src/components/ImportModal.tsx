import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, Copy, Download, LoaderCircle, Monitor, PartyPopper, Tv, Upload } from 'lucide-react';
import { api, errorMessage } from '../api';
import { copyToClipboard } from '../lib/clipboard';
import type { ImportResult, Meta, ToastItem, ToastTone, WatchlistPayload } from '../types';
import { Modal } from './Modal';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  onBackToSettings?: () => void;
  meta: Meta;
  onApplyData: (data: WatchlistPayload, options?: { alerts?: boolean }) => void;
  onUndo?: () => void;
  pushToast: (message: string, tone?: ToastTone, action?: ToastItem['action']) => void;
}

export function ImportModal({
  open,
  onClose,
  onBackToSettings,
  meta,
  onApplyData,
  onUndo,
  pushToast,
}: ImportModalProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ added: string[]; skipped: string[] } | null>(null);
  const [error, setError] = useState('');
  const [callbackCopied, setCallbackCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setResult(null);
      setError('');
      setCallbackCopied(false);
    }
  }, [open]);

  useEffect(() => {
    if (!callbackCopied) return;
    const timer = window.setTimeout(() => setCallbackCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [callbackCopied]);

  const handlePasteImport = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!text.trim()) {
      setError('Paste at least one channel name or Twitch link.');
      return;
    }
    setBusy(true);
    try {
      const response = await api<ImportResult>('/watchlist/import', { method: 'POST', body: { text } });
      onApplyData(response, { alerts: false });
      setResult({ added: response.added, skipped: response.skipped });
      setText('');
      if (response.added.length > 0) {
        pushToast(
          `Imported ${response.added.length} channel${response.added.length === 1 ? '' : 's'}${
            response.skipped.length > 0 ? `. Skipped ${response.skipped.length}.` : '.'
          }`,
          'success',
          response.undo && onUndo ? { label: 'Undo', onClick: onUndo } : undefined,
        );
      } else {
        pushToast('Everyone in that list was already on your watchlist or could not be found.', 'info');
      }
    } catch (importError) {
      setError(errorMessage(importError));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setText('');
    setResult(null);
    setError('');
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const backToSettings = () => {
    if (busy || !onBackToSettings) return;
    reset();
    onBackToSettings();
  };

  const publicOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const callbackUrl = meta.callbackUrl;
  // The desktop app ignores the origin hint and always uses its one fixed localhost callback.
  const importHref = meta.desktop
    ? '/api/twitch/import/start'
    : `/api/twitch/import/start${publicOrigin ? `?origin=${encodeURIComponent(publicOrigin)}` : ''}`;

  const handleCopyCallback = async () => {
    const copied = await copyToClipboard(callbackUrl);
    if (copied) {
      setCallbackCopied(true);
      pushToast('Callback address copied.', 'success');
    } else {
      pushToast('Could not copy the callback address. Select it and copy it manually.', 'error');
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Import your Twitch follows"
      subtitle="Bring everyone over at once. Removing anyone later takes one click."
      nav={
        onBackToSettings ? (
          <button
            type="button"
            className="modal-back-btn"
            onClick={backToSettings}
            disabled={busy}
          >
            <ArrowLeft size={15} aria-hidden="true" /> Back to Settings
          </button>
        ) : null
      }
    >
      <section className="import-option">
        <div className="import-option-head">
          <span className="option-icon option-icon-twitch" aria-hidden="true">
            <Tv size={21} />
          </span>
          <div>
            <h3>Your entire following list</h3>
            <p>
              Connect Twitch and we will add every channel you follow. Channels already on your list are skipped, and
              your existing favorites stay as they are.
            </p>
          </div>
        </div>

        {meta.twitchConfigured ? (
          <a className="btn btn-primary btn-wide" href={importHref}>
            <Download size={17} /> Connect Twitch and import
          </a>
        ) : (
          <div className="setup-note">
            <strong>Twitch keys are not set on this server yet.</strong>
            {meta.desktop && meta.configFile ? (
              <p>
                Save these two lines in <code className="env-file-path">{meta.configFile}</code>, then restart the app:
              </p>
            ) : (
              <p>
                Add these two values to your environment (or to <code>.env</code>), then restart the app:
              </p>
            )}
            <ul>
              <li>
                <code>TWITCH_CLIENT_ID</code>
              </li>
              <li>
                <code>TWITCH_CLIENT_SECRET</code>
              </li>
            </ul>
            <p>Then add the callback address below to the OAuth Redirect URLs in your Twitch developer app:</p>
            {meta.mode === 'demo' && (
              <p className="setup-hint">No keys handy? Use the paste box below to try importing channel names in demo mode.</p>
            )}
          </div>
        )}

        <div className={`callback-card ${meta.desktop ? 'is-desktop' : ''}`}>
          <div className="callback-card-text">
            <span className="callback-card-label">
              {meta.desktop ? (
                <>
                  <Monitor size={13} /> Desktop callback address · stays the same
                </>
              ) : (
                'Callback address (OAuth redirect URL)'
              )}
            </span>
            <code>{callbackUrl}</code>
          </div>
          <button
            type="button"
            className={`icon-btn icon-btn-soft callback-copy ${callbackCopied ? 'is-copied' : ''}`}
            onClick={() => void handleCopyCallback()}
            aria-label="Copy callback address"
            title="Copy callback address"
          >
            {callbackCopied ? <Check size={17} /> : <Copy size={17} />}
          </button>
        </div>
        <p className="callback-hint">
          {meta.desktop
            ? 'Use this exact URL in your Twitch app. It stays the same every time you open the desktop app, so you only add it once.'
            : 'Use this exact URL in your Twitch app. Every character, including the port and path, must match.'}
        </p>
      </section>

      <div className="or-divider">
        <span>or paste a list</span>
      </div>

      <form className="import-paste" onSubmit={handlePasteImport}>
        <label htmlFor="import-text" className="field-label">
          Channel names or Twitch links
        </label>
        <textarea
          id="import-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={'lunarae\nmossy_mic, https://twitch.tv/pixelpilot'}
          rows={5}
          disabled={busy}
          spellCheck={false}
        />
        <p className="field-hint">Separate names with a new line, comma, or space. You can paste up to 500 at a time.</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="import-actions">
          <button type="submit" className="btn btn-soft" disabled={busy || !text.trim()}>
            {busy ? <LoaderCircle size={17} className="spin" /> : <Upload size={17} />}
            {busy ? 'Adding…' : 'Add channels'}
          </button>
          <button type="button" className="btn btn-quiet" onClick={close} disabled={busy}>
            Close
          </button>
        </div>
      </form>

      {result && (
        <div className="import-result" role="status">
          <span className="import-result-icon" aria-hidden="true">
            <PartyPopper size={20} />
          </span>
          <div>
            <strong>Import finished</strong>
            <p>
              {result.added.length} channel{result.added.length === 1 ? '' : 's'} added
              {result.skipped.length > 0
                ? `, ${result.skipped.length} skipped because they were already listed or not found`
                : ''}
              .
            </p>
          </div>
        </div>
      )}
    </Modal>
  );
}
