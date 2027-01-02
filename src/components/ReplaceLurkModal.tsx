import { streamerName } from '../lib/format';
import type { LurkSlotNumber, LurkSlots, Streamer } from '../types';
import { Modal } from './Modal';

interface ReplaceLurkModalProps {
  targetLogin: string | null;
  streamers: Streamer[];
  lurks: LurkSlots;
  onCancel: () => void;
  onReplace: (login: string, slot: LurkSlotNumber) => void;
}

export function ReplaceLurkModal({ targetLogin, streamers, lurks, onCancel, onReplace }: ReplaceLurkModalProps) {
  const target = targetLogin ? (streamers.find((streamer) => streamer.login === targetLogin) ?? null) : null;
  const targetLabel = target ? streamerName(target) : (targetLogin ?? '');

  return (
    <Modal
      open={Boolean(targetLogin)}
      onClose={onCancel}
      title="Replace a lurk?"
      subtitle={targetLogin ? `Start hanging out with ${targetLabel} and keep one lurk.` : undefined}
      footer={
        <div className="modal-foot-row">
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      }
    >
      <div className="replace-lurk-prompt">
        <p className="replace-lurk-copy">Both lurk slots are running. Pick the lurk to replace. The other lurk keeps its timer.</p>
        <div className="replace-lurk-list">
          {[0, 1].map((index) => {
            const lurk = lurks[index];
            if (!lurk) return null;
            const slot = (index + 1) as LurkSlotNumber;
            const otherSlot = (index === 0 ? 2 : 1) as LurkSlotNumber;
            const lurker = streamers.find((streamer) => streamer.login === lurk.login);
            const otherLurk = lurks[index === 0 ? 1 : 0];
            const otherLurker = otherLurk ? streamers.find((streamer) => streamer.login === otherLurk.login) : null;
            const name = lurker ? streamerName(lurker) : lurk.login;
            const otherName = otherLurk ? (otherLurker ? streamerName(otherLurker) : otherLurk.login) : '';
            return (
              <button
                key={slot}
                type="button"
                className="replace-lurk-option"
                data-slot={slot}
                aria-label={`Replace Lurk ${slot}: ${name}${
                  otherName ? `. Keep Lurk ${otherSlot}: ${otherName}` : ''
                }.`}
                onClick={() => {
                  if (targetLogin) onReplace(targetLogin, slot);
                }}
              >
                <span className="replace-lurk-slot">Replace Lurk {slot}</span>
                <strong>{name}</strong>
                <span className="replace-lurk-note">
                  {otherName ? `Ends this lurk and keeps Lurk ${otherSlot}: ${otherName}.` : 'Ends this lurk.'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
