
import { ITranslate, ITranslateOptions } from 'comment-translate-manager';
import { LanguageModelChat, LanguageModelChatMessage, lm } from 'vscode';
import { getConfig, onConfigChange } from '../configuration';

export class CopilotTranslate implements ITranslate {

    private _model: LanguageModelChat | undefined;
    private _blockedModelIds = new Set<string>();

    public maxLen = 1000;
    constructor() {
        onConfigChange('copilot.model', () => {
            this._model = undefined;
            this._blockedModelIds.clear();
        });
    }

    async getCandidates(): Promise<LanguageModelChat[]> {
        const preferred = getConfig<string>('copilot.model', '');
        const models = await lm.selectChatModels({ vendor: 'copilot' });
        const rawModels = models.length > 0 ? models : await lm.selectChatModels();
        const available = rawModels.filter(m => !this._blockedModelIds.has(m.id));
        if (available.length === 0) {
            return [];
        }

        const ordered: LanguageModelChat[] = [];
        const pushUnique = (m?: LanguageModelChat) => {
            if (m && !ordered.some(x => x.id === m.id)) {
                ordered.push(m);
            }
        };

        if (preferred) {
            pushUnique(available.find(m => m.id === preferred || m.family === preferred));
        }
        pushUnique(available.find(m => m.family === 'auto' || m.id.toLowerCase().includes('auto')));
        for (const m of available) {
            pushUnique(m);
        }
        return ordered;
    }

    async getModel(): Promise<LanguageModelChat | undefined> {
        if (this._model && !this._blockedModelIds.has(this._model.id)) {
            return this._model;
        }
        const candidates = await this.getCandidates();
        this._model = candidates[0];
        return this._model;
    }

    async translate(content: string, { to = 'auto' }: ITranslateOptions): Promise<string> {
        const messages = [
            LanguageModelChatMessage.User(
                `Translate to ${to}. Return only translated text with the exact same number of lines. Do not add blank lines. Preserve placeholders like ⟦0⟧ verbatim.`
            ),
            LanguageModelChatMessage.User(content)
        ];

        let candidates = this._model && !this._blockedModelIds.has(this._model.id)
            ? [this._model, ...(await this.getCandidates()).filter(m => m.id !== this._model!.id)]
            : await this.getCandidates();

        if (candidates.length === 0) {
            return '';
        }

        let lastError: unknown;
        for (const model of candidates) {
            try {
                const chatResponse = await model.sendRequest(messages, {});
                const texts: string[] = [];
                for await (const fragment of chatResponse.text) {
                    texts.push(fragment);
                }
                this._model = model;
                return texts.join('');
            } catch (err: any) {
                lastError = err;
                const msg = String(err?.message || err);
                // Some Copilot models (e.g. core-only models) are exposed by selectChatModels
                // but rejected when invoked by third-party extensions; skip and try the next one.
                if (msg.includes('only available to VS Code core')) {
                    this._blockedModelIds.add(model.id);
                    if (this._model?.id === model.id) {
                        this._model = undefined;
                    }
                    continue;
                }
                throw err;
            }
        }

        throw lastError;
    }

    link(content: string, opts: ITranslateOptions): string {
        if (content || opts) { }
        return '';
    }
}
