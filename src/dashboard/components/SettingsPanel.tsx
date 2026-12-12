import type { Settings } from '../../shared/types';
import { capabilityMatrix } from '../../shared/providers/registry';
import { DEFAULT_MODELS } from '../../shared/ai/llm';

interface Props {
  settings: Settings;
  onChange: (s: Settings) => void;
}

function Select<T extends string | number>(props: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; hint?: string }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select
        value={String(props.value)}
        onChange={(e) => {
          const raw = e.target.value;
          const opt = props.options.find(([v]) => String(v) === raw);
          if (opt) props.onChange(opt[0]);
        }}
      >
        {props.options.map(([v, l]) => (
          <option key={String(v)} value={String(v)}>
            {l}
          </option>
        ))}
      </select>
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

export function SettingsPanel({ settings: s, onChange }: Props) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...s, [k]: v });
  const caps = capabilityMatrix(s.providers, { keys: s.keys, niche: 'general' });
  return (
    <details className="advanced">
      <summary>Advanced settings</summary>
      <div className="grid3">
        <Select
          label="Visual preference"
          value={s.visualPreference}
          onChange={(v) => set('visualPreference', v)}
          options={[
            ['automatic', 'Automatic'],
            ['images_only', 'Images only'],
            ['videos_only', 'Videos only'],
            ['prefer_images', 'Prefer images'],
            ['prefer_videos', 'Prefer videos'],
            ['archives_first', 'Archives first'],
          ]}
        />
        <Select
          label="Search depth"
          value={s.searchDepth}
          onChange={(v) => set('searchDepth', v)}
          options={[
            ['fast', 'Fast'],
            ['balanced', 'Balanced'],
            ['deep', 'Deep'],
            ['maximum', 'Maximum'],
          ]}
        />
        <Select
          label="Image quality"
          value={s.imageQuality}
          onChange={(v) => set('imageQuality', v)}
          options={[
            ['best', 'Best available'],
            ['hd', 'HD (1280)'],
            ['fullhd', 'Full HD (1920)'],
            ['4k', '4K (3840)'],
          ]}
        />
        <Select
          label="Aspect ratio"
          value={s.aspectRatio}
          onChange={(v) => set('aspectRatio', v)}
          options={[
            ['automatic', 'Automatic'],
            ['16:9', '16:9'],
            ['9:16', '9:16'],
            ['1:1', '1:1'],
          ]}
        />
        <Select
          label="Duplicate protection"
          value={s.duplicateProtection}
          onChange={(v) => set('duplicateProtection', v)}
          options={[
            ['standard', 'Standard'],
            ['strict', 'Strict'],
          ]}
        />
        <Select
          label="Download mode"
          value={s.downloadMode}
          onChange={(v) => set('downloadMode', v)}
          options={[
            ['automatic', 'Automatic download'],
            ['preview', 'Preview before download'],
            ['research_links', 'Research links only'],
          ]}
        />
        <Select
          label="Alternatives per timestamp"
          value={s.alternatives}
          onChange={(v) => set('alternatives', v)}
          options={[
            [0, '0'],
            [2, '2'],
            [5, '5'],
          ]}
          hint="Saved in a separate Alternatives folder."
        />
        <Select
          label="License policy"
          value={s.rightsPolicy}
          onChange={(v) => set('rightsPolicy', v)}
          options={[
            ['commercial', 'Commercial reuse (monetised video)'],
            ['noncommercial', 'Non-commercial allowed'],
            ['public_domain_only', 'Public domain / CC0 only'],
          ]}
        />
        <Select
          label="Filenames"
          value={s.filenameMode}
          onChange={(v) => set('filenameMode', v)}
          options={[
            ['exact', 'Exact timestamp (0-05)'],
            ['zero_padded', 'Zero padded (00-05)'],
          ]}
        />
        <Select
          label="Generated graphics"
          value={s.graphicResolution}
          onChange={(v) => set('graphicResolution', v)}
          options={[
            ['1080p', '1920×1080'],
            ['4k', '3840×2160'],
          ]}
        />
        <label className="field">
          <span>Max video size (MB)</span>
          <input type="number" min={10} max={4000} value={s.maxVideoMB} onChange={(e) => set('maxVideoMB', Math.max(10, Number(e.target.value) || 250))} />
        </label>
        <label className="field">
          <span>Project storage limit (MB, 0 = none)</span>
          <input type="number" min={0} value={s.storageLimitMB} onChange={(e) => set('storageLimitMB', Math.max(0, Number(e.target.value) || 0))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={s.generateGraphics} onChange={(e) => set('generateGraphics', e.target.checked)} />
          Generate maps and charts when no licensed media fits
        </label>
        <label className="check">
          <input type="checkbox" checked={s.allowWebm} onChange={(e) => set('allowWebm', e.target.checked)} />
          Allow WebM/Ogg video (kept as .webm — never renamed)
        </label>
      </div>

      <h4>Sources</h4>
      <div className="grid3">
        {Object.keys(s.providers).map((id) => (
          <label className="check" key={id}>
            <input type="checkbox" checked={s.providers[id] !== false} onChange={(e) => set('providers', { ...s.providers, [id]: e.target.checked })} />
            {id}
          </label>
        ))}
      </div>

      <h4>Optional API keys</h4>
      <p className="muted">Stored only in this browser (chrome.storage.local). Never written to project files, reports or logs.</p>
      <div className="grid3">
        <label className="field">
          <span>Pexels API key</span>
          <input type="password" autoComplete="off" value={s.keys.pexels ?? ''} onChange={(e) => set('keys', { ...s.keys, pexels: e.target.value.trim() || undefined })} />
        </label>
        <label className="field">
          <span>Pixabay API key</span>
          <input type="password" autoComplete="off" value={s.keys.pixabay ?? ''} onChange={(e) => set('keys', { ...s.keys, pixabay: e.target.value.trim() || undefined })} />
        </label>
        <label className="field">
          <span>Openverse client ID / secret (optional)</span>
          <div className="row">
            <input placeholder="client id" type="password" autoComplete="off" value={s.keys.openverseClientId ?? ''} onChange={(e) => set('keys', { ...s.keys, openverseClientId: e.target.value.trim() || undefined })} />
            <input placeholder="client secret" type="password" autoComplete="off" value={s.keys.openverseClientSecret ?? ''} onChange={(e) => set('keys', { ...s.keys, openverseClientSecret: e.target.value.trim() || undefined })} />
          </div>
        </label>
      </div>

      <h4>Optional AI scene planning</h4>
      <p className="muted">Off by default. The free rule-based planner is always used; AI only adds scene suggestions. When enabled, the narration text is sent to the provider you choose.</p>
      <div className="grid3">
        <label className="check">
          <input type="checkbox" checked={s.ai.enabled} onChange={(e) => set('ai', { ...s.ai, enabled: e.target.checked })} />
          Enable AI scene planning
        </label>
        <Select
          label="Provider"
          value={s.ai.provider}
          onChange={(v) => set('ai', { ...s.ai, provider: v, model: undefined })}
          options={[
            ['anthropic', 'Anthropic Claude'],
            ['openai', 'OpenAI'],
            ['gemini', 'Google Gemini'],
            ['compatible', 'OpenAI-compatible endpoint'],
          ]}
        />
        <label className="field">
          <span>API key</span>
          <input type="password" autoComplete="off" value={s.ai.apiKey ?? ''} onChange={(e) => set('ai', { ...s.ai, apiKey: e.target.value.trim() || undefined })} />
        </label>
        <label className="field">
          <span>Model</span>
          <input placeholder={DEFAULT_MODELS[s.ai.provider] || 'model id'} value={s.ai.model ?? ''} onChange={(e) => set('ai', { ...s.ai, model: e.target.value.trim() || undefined })} />
        </label>
        {s.ai.provider === 'compatible' && (
          <label className="field">
            <span>Base URL</span>
            <input placeholder="https://host/v1" value={s.ai.baseUrl ?? ''} onChange={(e) => set('ai', { ...s.ai, baseUrl: e.target.value.trim() || undefined })} />
          </label>
        )}
        <label className="check consent">
          <input type="checkbox" checked={s.ai.consent} onChange={(e) => set('ai', { ...s.ai, consent: e.target.checked })} />I understand the full script narration will be sent to this AI provider.
        </label>
      </div>

      <h4>Provider status</h4>
      <table className="caps">
        <thead>
          <tr>
            <th>Source</th>
            <th>Media</th>
            <th>Status</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {caps.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.media}</td>
              <td>
                <span className={`pill ${r.status.startsWith('active') ? 'ok' : r.status.includes('key') ? 'warn' : 'off'}`}>{r.status}</span>
              </td>
              <td className="muted">{r.notes}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
