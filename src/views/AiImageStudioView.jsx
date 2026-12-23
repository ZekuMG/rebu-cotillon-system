import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Image as ImageIcon,
  Images,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  WandSparkles,
  X,
} from 'lucide-react';
import { hasPermission } from '../utils/userPermissions';
import {
  AI_IMAGE_PROMPT_LIMIT,
  AI_IMAGE_REFERENCE_LIMIT,
  AI_IMAGE_SIZES,
  buildAiImageRequest,
  createReferenceFromResult,
  getAiImageRequestError,
  prepareAiImageReference,
} from '../utils/aiImageStudio';
import { invokeAiImageStudio } from '../services/aiImageStudio';
import './AiImageStudioView.css';

const PROMPT_STARTERS = [
  { label: 'Foto de producto', text: 'Foto de producto, fondo blanco limpio, luz suave de estudio' },
  { label: 'Para redes', text: 'Composición festiva para redes, colores vivos y espacio para texto' },
  { label: 'Mejorar foto', text: 'Mejorar iluminación, conservar el producto y limpiar el fondo' },
];

const RESULT_LIMIT = 8;
const fullReferencesMessage = `Ya hay ${AI_IMAGE_REFERENCE_LIMIT} referencias. Quitá una para agregar otra.`;

const downloadResult = (result) => {
  const link = document.createElement('a');
  link.href = result.imageDataUrl;
  link.download = `rebu-ia-${result.id}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
};

export default function AiImageStudioView({ currentUser }) {
  const canGenerate = hasPermission(currentUser, 'aiImages.generate');
  const canEdit = hasPermission(currentUser, 'aiImages.edit');
  const [mode, setMode] = useState(canGenerate ? 'generate' : 'edit');
  const [prompt, setPrompt] = useState('');
  const [sizeId, setSizeId] = useState('square');
  const [references, setReferences] = useState([]);
  const [results, setResults] = useState([]);
  const [activeResultId, setActiveResultId] = useState(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);
  const promptRef = useRef(null);
  const referencePanelRef = useRef(null);

  const activeResult = results.find((result) => result.id === activeResultId) || results[0];
  const isEditMode = mode === 'edit';
  const modeAllowed = isEditMode ? canEdit : canGenerate;
  const busy = isRunning || isPreparing;
  const referenceIds = isEditMode ? references.map((reference) => reference.id).join(',') : '';
  const isPrevious = activeResult && (
    isRunning || error?.field === 'service' || activeResult !== results[0] ||
    activeResult.mode !== mode || activeResult.sizeId !== sizeId || activeResult.prompt !== prompt.trim() ||
    activeResult.referenceIds !== referenceIds
  );

  useEffect(() => {
    if (mode === 'generate' && !canGenerate && canEdit) setMode('edit');
    if (mode === 'edit' && !canEdit && canGenerate) setMode('generate');
  }, [canEdit, canGenerate, mode]);

  useEffect(() => {
    if (error?.field === 'prompt') promptRef.current?.focus();
    if (error?.field === 'references') referencePanelRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const changePrompt = (value) => {
    setPrompt(value);
    if (error?.field === 'prompt' && !getAiImageRequestError({ prompt: value })) setError(null);
  };

  const handleReferenceFiles = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || busy || !canEdit) return;

    const remaining = AI_IMAGE_REFERENCE_LIMIT - references.length;
    if (remaining <= 0) {
      setError({ field: 'references', message: fullReferencesMessage });
      return;
    }

    setError(null);
    setIsPreparing(true);
    try {
      const prepared = await Promise.all(files.slice(0, remaining).map(prepareAiImageReference));
      setReferences((current) => [...current, ...prepared]);
      if (files.length > prepared.length) {
        setError({
          field: 'references',
          warning: true,
          message: `Agregaste ${prepared.length} de ${files.length} archivos. Máximo ${AI_IMAGE_REFERENCE_LIMIT} referencias.`,
        });
      }
    } catch (nextError) {
      setError({ field: 'references', message: nextError?.message || 'No se pudo preparar la referencia.' });
    } finally {
      setIsPreparing(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy || !modeAllowed) return;
    const request = { mode, prompt, sizeId, references };
    const validation = getAiImageRequestError(request);
    setError(validation);
    if (validation) return;

    try {
      const payload = buildAiImageRequest(request);
      setIsRunning(true);
      const response = await invokeAiImageStudio(payload);
      const result = {
        id: `${Date.now()}`,
        imageDataUrl: response.imageDataUrl,
        prompt: payload.prompt,
        mode: payload.mode,
        sizeId,
        referenceIds,
        width: Number(response.width || payload.width),
        height: Number(response.height || payload.height),
        time: new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      };
      setResults((current) => [result, ...current].slice(0, RESULT_LIMIT));
      setActiveResultId(result.id);
    } catch (nextError) {
      setError({ field: 'service', message: nextError?.message || 'No se pudo generar la imagen.' });
    } finally {
      setIsRunning(false);
    }
  };

  const useAsReference = () => {
    if (!activeResult || !canEdit || busy) return;
    setMode('edit');
    if (references.length >= AI_IMAGE_REFERENCE_LIMIT) {
      setError({ field: 'references', message: fullReferencesMessage, warning: true });
      return;
    }
    const reference = createReferenceFromResult(activeResult);
    setReferences((current) => [reference, ...current]);
    setError(null);
  };

  const renderError = (field) => error?.field === field && (
    <div className={`ai-studio-error${error.warning ? ' is-warning' : ''}`} id={`ai-studio-${field}-error`} role="alert">
      {error.message}
    </div>
  );

  return (
    <section className="ai-studio-view" aria-label="Estudio de imágenes IA">
      <div className="ai-studio-workbench">
        <form className="ai-studio-controls" onSubmit={handleSubmit}>
          <div className="ai-studio-fields">
            <div className="ai-studio-section-heading" id="ai-studio-mode">Tipo de trabajo</div>
            <div className="ai-studio-mode-switch" role="group" aria-labelledby="ai-studio-mode">
              <button type="button" disabled={!canGenerate || busy} className={!isEditMode ? 'is-active' : ''} aria-pressed={!isEditMode} onClick={() => { setMode('generate'); setError(null); }}>
                <Sparkles size={17} /> Generar
              </button>
              <button type="button" disabled={!canEdit || busy} className={isEditMode ? 'is-active' : ''} aria-pressed={isEditMode} onClick={() => { setMode('edit'); setError(null); }}>
                <ImageIcon size={17} /> Editar
              </button>
            </div>

            {isEditMode && (
              <div className="ai-studio-reference-panel" ref={referencePanelRef}>
                <div className="ai-studio-label-row">
                  <span className="ai-studio-section-heading">Imágenes de referencia</span>
                  <span>{references.length}/{AI_IMAGE_REFERENCE_LIMIT}</span>
                </div>
                <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden disabled={busy} onChange={handleReferenceFiles} />
                <div className="ai-studio-reference-grid">
                  {references.map((reference) => (
                    <div className="ai-studio-reference" key={reference.id}>
                      <img src={reference.dataUrl} alt={reference.name} />
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Quitar ${reference.name}`}
                        onClick={() => {
                          setReferences((current) => current.filter((item) => item.id !== reference.id));
                          if (error?.field === 'references') setError(null);
                        }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                  {references.length < AI_IMAGE_REFERENCE_LIMIT && (
                    <button type="button" className="ai-studio-add-reference" onClick={() => fileInputRef.current?.click()} disabled={busy}
                      title="PNG, JPG o WebP de hasta 8 MB. Las referencias cargadas se reducen a 512 px como máximo.">
                      {isPreparing ? <LoaderCircle className="animate-spin" size={18} /> : <UploadCloud size={18} />}
                      <span>{references.length ? 'Sumar' : 'Cargar'}</span>
                    </button>
                  )}
                </div>
                {renderError('references')}
              </div>
            )}

            <div className="ai-studio-prompt-wrap">
              <div className="ai-studio-label-row">
                <label className="ai-studio-section-heading" htmlFor="ai-studio-prompt">Instrucción</label>
                <span>{prompt.length}/{AI_IMAGE_PROMPT_LIMIT}</span>
              </div>
              <textarea
                ref={promptRef}
                id="ai-studio-prompt"
                value={prompt}
                onChange={(event) => changePrompt(event.target.value)}
                maxLength={AI_IMAGE_PROMPT_LIMIT}
                aria-invalid={error?.field === 'prompt'}
                aria-describedby={error?.field === 'prompt' ? 'ai-studio-prompt-error' : undefined}
                rows={5}
                placeholder={isEditMode ? 'Ej.: mantené el producto, quitá el fondo y mejorá la luz...' : 'Ej.: foto de un kit de cumpleaños sobre fondo claro...'}
                disabled={isRunning}
              />
              {renderError('prompt')}
            </div>
            <div className="ai-studio-starters" role="group" aria-label="Sugerencias de instrucciones">
              {PROMPT_STARTERS.map(({ label, text }) => (
                <button type="button" key={label} title={text} onClick={() => changePrompt(text)} disabled={isRunning}>{label}</button>
              ))}
            </div>

            <div className="ai-studio-section-heading" id="ai-studio-format">Formato de salida</div>
            <div className="ai-studio-size-grid" role="group" aria-labelledby="ai-studio-format">
              {AI_IMAGE_SIZES.map((size) => (
                <button type="button" key={size.id} className={sizeId === size.id ? 'is-active' : ''} aria-pressed={sizeId === size.id} onClick={() => setSizeId(size.id)} disabled={isRunning}>
                  <span className={`ai-studio-ratio ai-studio-ratio--${size.id}`} />
                  <span><strong>{size.label}</strong><small>{size.detail}</small></span>
                </button>
              ))}
            </div>
          </div>

          <div className="ai-studio-submit">
            {renderError('service')}
            <button className="ai-studio-run" type="submit" disabled={busy || !modeAllowed}>
              {isRunning ? <LoaderCircle className="animate-spin" size={19} /> : <WandSparkles size={19} />}
              {isEditMode ? 'Crear edición' : 'Generar imagen'}
            </button>
            <p className="ai-studio-usage-note"><ShieldCheck size={14} /> Usa la cuota diaria de Cloudflare Workers AI.</p>
          </div>
        </form>

        <div className="ai-studio-proof-area">
          <div className="ai-studio-proof">
            {activeResult ? (
              <img src={activeResult.imageDataUrl} alt={`Resultado: ${activeResult.prompt}`} />
            ) : (
              <div className="ai-studio-empty">
                <div><Images size={34} /></div>
                <strong>La próxima prueba aparece acá</strong>
              </div>
            )}
            {isRunning && (
              <div className="ai-studio-processing" role="status">
                <LoaderCircle className="animate-spin" size={28} />
                <strong>{isEditMode ? 'Creando edición…' : 'Generando imagen…'}</strong>
              </div>
            )}
          </div>

          {activeResult && (
            <div className="ai-studio-proof-actions">
              <button type="button" disabled={isRunning} onClick={() => downloadResult(activeResult)}><Download size={17} /> Descargar PNG</button>
              <button type="button" onClick={useAsReference} disabled={!canEdit || busy}><RotateCcw size={17} /> Usar como referencia</button>
              <span className="ai-studio-proof-meta" role="status" title={activeResult.prompt}>
                {isPrevious && 'Prueba anterior · '}{activeResult.mode === 'edit' ? 'Edición' : 'Generación'} · {activeResult.width} × {activeResult.height} · {activeResult.time}
              </span>
            </div>
          )}

          <div className="ai-studio-contact-sheet">
            <div className="ai-studio-contact-title">
              <span><Images size={16} /> Pruebas de esta sesión</span>
              <small>{results.length}/{RESULT_LIMIT}</small>
            </div>
            {results.length > 0 ? (
              <div className="ai-studio-result-grid">
                {results.map((result) => (
                  <button
                    type="button"
                    key={result.id}
                    className={activeResult === result ? 'is-active' : ''}
                    aria-pressed={activeResult === result}
                    aria-label={`${result.mode === 'edit' ? 'Edición' : 'Generación'} de las ${result.time} · ${result.prompt}`}
                    title={result.prompt}
                    disabled={isRunning}
                    onClick={() => setActiveResultId(result.id)}
                  >
                    <img src={result.imageDataUrl} alt="" />
                  </button>
                ))}
              </div>
            ) : <p>Descargá las imágenes que quieras conservar.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}
