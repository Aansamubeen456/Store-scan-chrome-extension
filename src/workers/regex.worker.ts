// The regex worker (docs/DESIGN.md §4.5, §11.4): runs the user's URL rules, one on some addresses at a
// time. It says when it starts, because a pattern can take for ever and only the panel can end that.
import { rewriteWith, type RegexAnswer, type RegexRequest } from '../core/images/url-rules';

const answer = (message: RegexAnswer): void => postMessage(message);

addEventListener('message', ({ data }) => {
  answer({ kind: 'started' });
  answer({ kind: 'done', ...rewriteWith(data as RegexRequest) });
});
