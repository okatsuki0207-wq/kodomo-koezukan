import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, Mic, Pause, Pencil, Play, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react';
import type { Category } from '../lib/categories';
import type { Keepsake } from '../lib/keepsakeStore';
import { refreshVoiceDownloadUrl } from '../lib/keepsakeStore';
import { getVoices, MAX_VOICES, MAX_EDIT_FILES, type KeepsakeEdit, type VoiceChange } from '../lib/voiceAssets';
import { autoTrimVoiceEdges } from '../lib/audioTrim';
import CategorySelect from './CategorySelect';
import PhotoEditor from './PhotoEditor';
import RecordingGuide from './RecordingGuide';
import VoiceTrimEditor from './VoiceTrimEditor';
import MemoDialog from './MemoDialog';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { canRecord, MAX_RECORD_SECONDS, useEditRecording } from '../hooks/useEditRecording';
import './edit-media/edit-media.css';

type Props = {
  item: Keepsake;
  categories: readonly Category[];
  mode?: 'normal' | 'add-voice-only';
  onSave: (base: Keepsake, changes: KeepsakeEdit, editId: string) => Promise<void>;
  describeError: (caught: unknown) => string;
  onClose: () => void;
};

type Slot = { key: string; id: string; url: string; path?: string | null; blob?: Blob; fresh: boolean; replaced: boolean };

const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('写真を読み込めませんでした。'));
    reader.onerror = () => reject(reader.error ?? new Error('写真を読み込めませんでした。'));
    reader.readAsDataURL(blob);
  });
}

export default function EditCardDialog({ item, categories, mode = 'normal', onSave, describeError, onClose }: Props) {
  const voiceOnly = mode === 'add-voice-only';
  const base = useRef(item).current; // ダイアログを開いた時点の不変な基準
  const editId = useRef(crypto.randomUUID());
  const submittedPayload = useRef<string | null>(null);
  const [name, setName] = useState(base.itemName);
  const [categoryId, setCategoryId] = useState<string | null>(base.categoryId ?? null);
  const [memo, setMemo] = useState(base.memo ?? '');
  const [memoOpen, setMemoOpen] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoSource, setPhotoSource] = useState('');
  const [originalPhoto, setOriginalPhoto] = useState<Blob | null>(null);
  const [slots, setSlots] = useState<Slot[]>(() =>
    getVoices(base).map((v) => ({ key: v.id, id: v.id, url: v.url, path: v.path, blob: (v as typeof v & { blob?: Blob }).blob, fresh: false, replaced: false })));
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [recPopupKey, setRecPopupKey] = useState<string | null>(null);
  const [confirmTakeKey, setConfirmTakeKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const recPopupKeyRef = useRef<string | null>(null);
  recPopupKeyRef.current = recPopupKey;
  const [target, setTarget] = useState<string | null>(null); // 録音/処理中のスロット
  const [processing, setProcessing] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [trimKey, setTrimKey] = useState<string | null>(null);
  const [trimPending, setTrimPending] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const dialog = useRef<HTMLFormElement | null>(null);
  const alive = useRef(true);
  const sessionRef = useRef(0);
  const owned = useRef(new Set<string>());
  const player = useRef<HTMLAudioElement | null>(null);
  const photoInput = useRef<HTMLInputElement | null>(null);
  const targetRef = useRef<string | null>(null);
  targetRef.current = target;

  const stopPlayback = useCallback(() => {
    const a = player.current;
    player.current = null;
    if (a) { a.onended = null; a.onerror = null; a.onpause = null; a.pause(); }
    setPlayingKey(null);
  }, []);

  const applyAudio = useCallback((key: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    owned.current.add(url);
    setSlots((list) => {
      const exists = list.some((s) => s.key === key);
      if (!exists) return list;
      return list.map((s) => {
        if (s.key !== key) return s;
        return { ...s, url, blob, replaced: true };
      });
    });
  }, []);
  useEffect(() => {
    const used = new Set(slots.map((slot) => slot.url));
    for (const url of owned.current) if (!used.has(url)) {
      URL.revokeObjectURL(url); owned.current.delete(url);
    }
  }, [slots]);

  const processBlob = useCallback(async (key: string, blob: Blob, session: number) => {
    setTrimKey(null); setProcessing(true); setVoiceError('');
    try {
      if (!blob.size) throw new Error('音声が空でした。');
      const trimmed = await autoTrimVoiceEdges(blob);
      if (!alive.current || session !== sessionRef.current) return;
      applyAudio(key, trimmed);
      // 録音ポップアップで録った声は、その場で聞いて確認する段階へ進む
      if (recPopupKeyRef.current === key) setConfirmTakeKey(key);
    } catch (caught) {
      if (!alive.current || session !== sessionRef.current) return;
      if (recPopupKeyRef.current === key) setRecPopupKey(null);
      setVoiceError(`音声を処理できませんでした。${caught instanceof Error ? caught.message : '別の音声でお試しください。'}`);
      // 追加スロットで未確定のものは空のまま残さない
      setSlots((list) => list.filter((s) => !(s.fresh && !s.replaced && s.key === key)));
    } finally {
      if (alive.current && session === sessionRef.current) { setProcessing(false); setTarget(null); }
    }
  }, [applyAudio]);

  const rec = useEditRecording((blob) => {
    const key = targetRef.current;
    if (key) void processBlob(key, blob, sessionRef.current);
  });

  useEffect(() => {
    alive.current = true;
    const urls = owned.current;
    return () => {
      alive.current = false;
      sessionRef.current++;
      const a = player.current;
      if (a) { a.onended = null; a.onerror = null; a.pause(); }
      player.current = null;
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);

  // 写真ソース用のblob URLも自分で作ったものだけ破棄
  const clearPhotoSource = () => {
    setPhotoSource((current) => { if (current.startsWith('blob:')) URL.revokeObjectURL(current); return ''; });
    setOriginalPhoto(null);
  };
  useEffect(() => () => { if (photoSource.startsWith('blob:')) URL.revokeObjectURL(photoSource); }, [photoSource]);

  const working = busy || rec.recording || rec.starting || processing || !!photoSource;
  const mediaLocked = working || trimPending;
  const close = () => { if (!lock.current && !photoSource) { rec.cancel(); stopPlayback(); onClose(); } };
  useDialogFocus(dialog, '[data-testid="button-edit-card"]', close);

  const onPhotoPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('写真を選んでください。'); return; }
    try { setOriginalPhoto(file); setPhotoSource(URL.createObjectURL(file)); setError(''); }
    catch { setError('写真を読み込めませんでした。別の写真を選んでください。'); }
  };

  const useOriginalPhoto = () => {
    if (!originalPhoto) return;
    void readBlobAsDataUrl(originalPhoto)
      .then((dataUrl) => { setPhoto(dataUrl); clearPhotoSource(); setError(''); })
      .catch(() => setError('写真を読み込めませんでした。もう一度お試しください。'));
  };

  const togglePlay = (slot: Slot) => {
    if (playingKey === slot.key) { stopPlayback(); return; }
    stopPlayback();
    const audio = new Audio(slot.url);
    player.current = audio;
    setPlayingKey(slot.key);
    const done = () => { if (player.current === audio) stopPlayback(); };
    audio.onended = done;
    audio.onpause = done;
    audio.onerror = () => { done(); if (alive.current) setVoiceError('録音を再生できませんでした。'); };
    audio.play().catch(() => { done(); if (alive.current) setVoiceError('録音を再生できませんでした。'); });
  };

  const record = async (key: string) => {
    if (mediaLocked) return;
    setTrimKey(null);
    stopPlayback(); setVoiceError(''); rec.setError('');
    setTarget(key);
    await rec.start();
  };
  useEffect(() => { if (!rec.recording && !rec.starting && !processing && target && rec.error) setTarget(null); }, [rec.recording, rec.starting, processing, target, rec.error]);

  const addSlot = (): string | null => {
    if (slots.length >= MAX_VOICES) return null;
    const key = `new-${crypto.randomUUID()}`;
    setSlots((list) => [...list, { key, id: crypto.randomUUID(), url: '', fresh: true, replaced: false }]);
    return key;
  };

  const openRecordPopup = (key: string) => { setRecPopupKey(key); setConfirmTakeKey(null); void record(key); };
  const addByRecording = () => { const key = addSlot(); if (key) openRecordPopup(key); };

  // 録音ポップアップで録った声は、終わったら自動で再生して確認する
  const togglePlayRef = useRef(togglePlay);
  togglePlayRef.current = togglePlay;
  const autoPlayedRef = useRef('');
  useEffect(() => {
    if (!confirmTakeKey) { autoPlayedRef.current = ''; return; }
    const slot = slots.find((s) => s.key === confirmTakeKey);
    if (slot?.url && autoPlayedRef.current !== `${slot.key}:${slot.url}`) {
      autoPlayedRef.current = `${slot.key}:${slot.url}`;
      togglePlayRef.current(slot);
    }
  }, [confirmTakeKey, slots]);

  const keepTake = () => { stopPlayback(); setSelectedKey(confirmTakeKey); setConfirmTakeKey(null); setRecPopupKey(null); };

  const redoTake = () => {
    const key = confirmTakeKey;
    if (!key) return;
    stopPlayback();
    setSlots((list) => list.map((s) => {
      if (s.key !== key) return s;
      if (s.fresh) return { ...s, url: '', blob: undefined, replaced: false };
      const original = getVoices(base).find((v) => v.id === s.id);
      return original ? { ...s, url: original.url, path: original.path, blob: (original as typeof original & { blob?: Blob }).blob, replaced: false } : s;
    }));
    setConfirmTakeKey(null);
    void record(key);
  };

  // マイク許可が出なかった等で録音が始まらなかったらポップアップを閉じる
  useEffect(() => { if (rec.error && recPopupKey) { setRecPopupKey(null); setConfirmTakeKey(null); } }, [rec.error, recPopupKey]);

  // 声を1件だけ消す。保存ずみの声は保存時にデータからも消し、追加した
  // だけの声はこの画面から取り除くだけでよい。
  const removeSlot = (slot: Slot) => {
    if (playingKey === slot.key) stopPlayback();
    if (trimKey === slot.key) setTrimKey(null);
    if (!slot.fresh) setRemovedIds((ids) => [...ids, slot.id]);
    setSlots((list) => list.filter((s) => s.key !== slot.key));
  };

  const cancelRecording = () => {
    const key = target;
    rec.cancel(); setProcessing(false); setTarget(null);
    setRecPopupKey(null); setConfirmTakeKey(null);
    if (key) setSlots((l) => l.filter((s) => !(s.key === key && s.fresh && !s.replaced)));
  };

  const submit = async () => {
    if (lock.current || mediaLocked) return;
    const clean = name.trim();
    if (!voiceOnly && !clean) { setError('キロクの名前を入力してください。'); return; }
    const changes: KeepsakeEdit = {};
    if (!voiceOnly && clean !== base.itemName) changes.itemName = clean;
    if (!voiceOnly && categoryId !== (base.categoryId ?? null)) changes.categoryId = categoryId;
    if (!voiceOnly && photo) changes.photo = photo;
    if (!voiceOnly && memo.trim() !== (base.memo ?? '').trim()) changes.memo = memo.trim();
    const voices: VoiceChange[] = slots.filter((s) => s.replaced && s.url && (!voiceOnly || s.fresh)).map((s) => ({ id: s.id, source: s.url }));
    if (voices.length) changes.voices = voices;
    if (removedIds.length) changes.removedVoiceIds = removedIds;
    if (voices.length + (photo ? 1 : 0) > MAX_EDIT_FILES) {
      setError('1回の保存で変更できる写真・音声は合計5ファイルまでです。音声5件と写真を変える場合は、写真の変更を戻して音声を保存し、もう一度編集して写真を変更してください。');
      return;
    }
    if (Object.keys(changes).length === 0) { close(); return; }
    // Retry the same payload with the same receipt. If the user changes a draft
    // after a failed/ambiguous save, it is a new operation, not a replay that
    // silently ignores their new choices. Conflicting old bases fail explicitly.
    const payload = JSON.stringify(changes);
    if (submittedPayload.current !== null && submittedPayload.current !== payload) editId.current = crypto.randomUUID();
    submittedPayload.current = payload;
    lock.current = true; setBusy(true); setError('');
    try { await onSave(base, changes, editId.current); lock.current = false; if (alive.current) onClose(); }
    catch (caught) { lock.current = false; if (alive.current) { setError(describeError(caught)); setBusy(false); } }
  };

  const previewPhoto = photo ?? base.photo;
  const canAdd = slots.length < MAX_VOICES && !mediaLocked;
  const micOk = canRecord();
  const visibleSlots = slots.filter((slot) => (!voiceOnly || slot.fresh));
  const selectedSlot = visibleSlots.find((slot) => slot.key === selectedKey) ?? null;
  const selectedIndex = selectedSlot ? visibleSlots.indexOf(selectedSlot) : -1;
  const confirmDeleteSlot = slots.find((slot) => slot.key === confirmDeleteKey) ?? null;

  return (
    <>
      <div className="overlay overlay-top" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <form ref={dialog} className="dialog dialog-small edit-dialog" role="dialog" aria-modal="true" aria-labelledby="edit-title" inert={!!photoSource} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="dialog-head">
            <div><h2 id="edit-title" className="dialog-title">{voiceOnly ? '声をついかする' : 'キロクをなおす'}</h2><p className="dialog-lede">{voiceOnly ? 'あたらしい声だけを追加できます。前の声や写真は変わりません。' : '写真・声・名前を変えられます。しまうまでは元のままです。'}</p></div>
            <button type="button" className="icon-button" disabled={busy} onClick={close} aria-label="閉じる" data-testid="button-close-edit"><X size={19} /></button>
          </div>
          {!voiceOnly && <>
          <div className="form-block">
            <label className="field-label" htmlFor="edit-item-name">なまえ</label>
            <input id="edit-item-name" className="title-input" value={name} disabled={busy} maxLength={48} onChange={(e) => { setName(e.currentTarget.value); setError(''); }} aria-invalid={!!error} data-testid="input-edit-name" />
          </div>
          <div className="form-block">
            <CategorySelect id="edit-category" categories={categories} value={categoryId} onChange={setCategoryId} disabled={busy} testId="select-edit-category" />
          </div>
          <div className="form-block">
            <span className="field-label">写真</span>
            <input ref={photoInput} className="sr-only" type="file" accept="image/*" tabIndex={-1} disabled={mediaLocked} onChange={onPhotoPick} aria-label="写真を選ぶ" data-testid="input-edit-photo" />
            <button type="button" className="em-photo" disabled={mediaLocked} onClick={() => photoInput.current?.click()} data-testid="button-edit-photo">
              {previewPhoto && <img src={previewPhoto} alt="現在の写真" />}
              <span className="em-photo-label"><Camera size={15} /> {photo ? '変更予定' : '写真を変更'}</span>
            </button>
            {photo && <button type="button" className="record-button em-inline" disabled={busy} onClick={() => { setPhoto(null); setOriginalPhoto(null); }} data-testid="button-undo-photo"><RotateCcw size={14} /> 元の写真にもどす</button>}
          </div>
          <button type="button" className={`memo-access-button${memo.trim() ? ' has-memo' : ''}`} onClick={() => setMemoOpen(true)} disabled={busy} aria-label={memo.trim() ? '詳細メモを編集' : '詳細メモを追加'} data-testid="button-open-edit-memo">
            <Pencil size={18} /> <span>{memo.trim() ? '詳細メモを編集' : '詳細メモを追加'}</span>
          </button>
          </>}
          <div className="form-block">
            <span className="field-label"><Mic size={14} /> 声（{slots.length}/{MAX_VOICES}）</span>
            {voiceOnly && <p className="field-hint">保存ずみの声はそのまま残ります。新しい声だけを録音します。</p>}
            {slots.length === 0 && <p className="field-hint">まだ声がありません。＋を押して録音できます。</p>}
            <div className="em-circles">
              {visibleSlots.map((slot, index) => (
                <div key={slot.key} className="em-circle-wrap">
                  <button type="button"
                    className={`em-circle${slot.url ? ' is-filled' : ''}${selectedKey === slot.key ? ' is-selected' : ''}`}
                    disabled={mediaLocked}
                    onClick={() => {
                      setSelectedKey(slot.key);
                      if (slot.url) { setTrimKey(null); togglePlay(slot); }
                      else openRecordPopup(slot.key);
                    }}
                    aria-label={slot.url ? `声${index + 1}を${playingKey === slot.key ? '止める' : '聞く'}` : `声${index + 1}を録音する`}
                    data-testid={`button-circle-voice-${index}`}>
                    {slot.url ? (playingKey === slot.key ? <Pause size={26} /> : <Play size={26} />) : <Mic size={26} />}
                  </button>
                  <span className="em-circle-label">{index + 1}</span>
                </div>
              ))}
              {slots.length < MAX_VOICES && (
                <div className="em-circle-wrap">
                  <button type="button" className="em-circle is-add" disabled={!canAdd || !micOk} onClick={addByRecording} aria-label="声を録音して追加" data-testid="button-add-voice-record"><Plus size={30} /></button>
                  <span className="em-circle-label">ついか</span>
                </div>
              )}
            </div>
            {selectedSlot && (
              <div className="em-tools">
                <button type="button" className="record-button" disabled={mediaLocked || !micOk} onClick={() => openRecordPopup(selectedSlot.key)} data-testid={`button-record-voice-${selectedIndex}`}><Mic size={14} /> {selectedSlot.url ? '録りなおす' : '録音'}</button>
                {!voiceOnly && selectedSlot.url && <button type="button" className="record-button" disabled={mediaLocked} onClick={() => { stopPlayback(); setTrimKey(selectedSlot.key); }} data-testid={`button-trim-voice-${selectedIndex}`}>波形でカット</button>}
                <button type="button" className="record-button danger" disabled={mediaLocked} onClick={() => setConfirmDeleteKey(selectedSlot.key)} aria-label={`声${selectedIndex + 1}を消す`} data-testid={`button-delete-voice-${selectedIndex}`}><Trash2 size={14} /> 消す</button>
              </div>
            )}
            {!voiceOnly && selectedSlot && trimKey === selectedSlot.key && selectedSlot.url && !working && <VoiceTrimEditor source={selectedSlot.blob ?? selectedSlot.url} refreshSource={!selectedSlot.blob && selectedSlot.path ? () => refreshVoiceDownloadUrl(selectedSlot.path!) : undefined} disabled={busy} onClose={() => setTrimKey(null)} onPendingChange={setTrimPending} onBeforePreview={stopPlayback} onApply={(blob) => { stopPlayback(); applyAudio(selectedSlot.key, blob); }} />}
            {!micOk && <p className="notice" role="status" data-testid="status-edit-unsupported"><span>このブラウザではマイク録音をご利用いただけません。</span></p>}
            {(voiceError || rec.error) && <p className="form-error" role="alert" data-testid="status-voice-error">{voiceError || rec.error}</p>}
            <p className="field-hint">録音は最大60秒。冒頭の無音は自動でカットします。</p>
          </div>
          {error && <p className="form-error" role="alert" data-testid="status-edit-error">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="cancel-button" disabled={busy} onClick={close} data-testid="button-cancel-edit">やめる</button>
            <button type="submit" className="save-button" disabled={mediaLocked || (voiceOnly && !slots.some((slot) => slot.fresh && slot.replaced && slot.url))} data-testid="button-save-edit"><Check size={16} /> {busy ? 'しまっています…' : voiceOnly ? '声を追加する' : 'なおしてしまう'}</button>
          </div>
        </form>
      </div>
      {recPopupKey && (
        <div className="overlay" style={{ zIndex: 60 }} role="presentation">
          <div className="em-rec-card" role="dialog" aria-modal="true" aria-label="声を録音する">
            {confirmTakeKey ? (
              <>
                <p className="em-rec-title">これで いい？</p>
                <p className="field-hint">いま録った声が流れます</p>
                <div className="em-rec-actions">
                  <div className="em-rec-action">
                    <button type="button" className="em-big-yes" onClick={keepTake} aria-label="これでいい" data-testid="button-keep-take"><Check size={36} /></button>
                    <span>これでいい</span>
                  </div>
                  <div className="em-rec-action">
                    <button type="button" className="em-big-redo" onClick={redoTake} aria-label="もういちど録る" data-testid="button-redo-take"><RotateCcw size={28} /></button>
                    <span>もういちど</span>
                  </div>
                </div>
              </>
            ) : processing && target === recPopupKey ? (
              <p className="em-rec-title" role="status">音声を準備しています…</p>
            ) : (
              <>
                {previewPhoto && <img className="em-guide-photo" src={previewPhoto} alt="このカードの写真" data-testid="img-guide-photo" />}
                <RecordingGuide phase={rec.recording ? 'recording' : 'guide'} />
                {rec.recording && (
                  <div className="em-meter" data-testid="status-recording">
                    <span className="em-meter-bar"><i style={{ transform: `scaleX(${Math.max(0.04, rec.level)})` }} /></span>
                    <span aria-live="off">録音中 {fmt(rec.seconds)} / {fmt(MAX_RECORD_SECONDS)}</span>
                  </div>
                )}
                <button type="button" className="em-big-stop" disabled={rec.starting} onClick={rec.stop} data-testid="button-stop-edit-recording">
                  {rec.starting ? 'まってね…' : <><Square size={26} /> おわり</>}
                </button>
                <button type="button" className="em-rec-cancel" onClick={cancelRecording} data-testid="button-cancel-recording">やめる</button>
              </>
            )}
          </div>
        </div>
      )}
      {confirmDeleteSlot && (
        <div className="overlay" style={{ zIndex: 61 }} role="presentation">
          <div className="em-rec-card" role="alertdialog" aria-modal="true" aria-label="声を消す確認">
            <p className="em-rec-title">この声を本当に消してもいいですか？</p>
            <p className="field-hint">消した声はもとに戻せません</p>
            <div className="em-confirm-actions">
              <button type="button" className="cancel-button" onClick={() => setConfirmDeleteKey(null)} data-testid="button-cancel-voice-delete">いいえ</button>
              <button type="button" className="em-danger-button" onClick={() => { const slot = confirmDeleteSlot; setConfirmDeleteKey(null); if (selectedKey === slot.key) setSelectedKey(null); removeSlot(slot); }} data-testid="button-confirm-voice-delete">はい、消す</button>
            </div>
          </div>
        </div>
      )}
      {photoSource && (
        <PhotoEditor
          source={photoSource}
          onCancel={clearPhotoSource}
          onUseOriginal={useOriginalPhoto}
          onApply={(processed) => { setPhoto(processed); clearPhotoSource(); setError(''); }}
        />
      )}
      {memoOpen && !voiceOnly && <MemoDialog value={memo} onClose={() => setMemoOpen(false)} onSave={(value) => { setMemo(value); setMemoOpen(false); }} />}
    </>
  );
}
