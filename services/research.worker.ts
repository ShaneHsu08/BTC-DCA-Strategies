import { study } from './research.ts';

self.onmessage = ({ data }) => {
    try {
        const result = study(data.params, data.history, data.options, (done, total) => {
            self.postMessage({ progress: Math.round(done * 100 / total) });
        });
        self.postMessage({ result });
    } catch (error) {
        self.postMessage({ error: error instanceof Error ? error.message : 'failed' });
    }
};
