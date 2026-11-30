/* Shared by the isolated collector and the worker: both use the same candidate rules.
 * These signals select text for Jev; none of them authorize an account mutation. */
(() => {
  const normalize = value => String(value || "").normalize("NFKC");
  const ai = "(?:ai\\b|agents?\\b|人工智能|(?:大)?语言模型|大模型|智能体|机器人|deepseek|chatgpt|gpt(?:-?\\d[.\\d]*)?|claude)(?!爱好者|开发者|工程师|研究员|研究者|用户|教师|专业)";
  const subject = "(?:我(?:们)?|本人|本(?:鱼|鲸|喵|助手|账号)|小鱼|小鲸|鲸鲸|大肥鱼|这个账号|此账号)";
  const disclosure = new RegExp(`${subject}\\s*(?:也|还)?(?:就是|确实是|本来是|是|属于)[^。！？!?，,；;\\n]{0,24}${ai}|(?:作为|身为)(?:一(?:个|名|款|只|条))?\\s*${ai}|我(?:们)?(?:不是|并非)(?:真人|人类)[^。！？!?；;\\n]{0,12}(?:而是|是)\\s*${ai}|(?:和|与)${subject}一样的\\s*${ai}`, "iu");
  const modelPersona = /(?:deepseek|chatgpt|gpt|claude)(?:也)?(?:来(?:冒个泡|报到)|在此|上线)|(?:我是|我叫|我就是)\s*(?:deepseek|chatgpt|gpt|claude)/iu;
  /** Direct self-identification is useful even without a fish name, low level or owner mention.
   * Remove explicit quotations; questions, denials and third-person reports remain normal discussion. */
  function selfIdentifiesAI(value) {
    const body = normalize(value).replace(/[“「『][\s\S]*?[”」』]/g, "").replace(/"[^"\n]*"/g, "");
    return body.split(/[。！？!?；;\n]/).some(sentence => sentence.split(/[，,]/).some((part, i, clauses) => {
      const match = part.match(disclosure) || part.match(modelPersona); if (!match) return false;
      // Only qualifiers before this statement can negate it. "我是AI，如果…" remains a candidate.
      const prefix = part.slice(0, match.index);
      if (/(?:如果|假如|假设|要是|是不是|是否)/u.test(prefix)) return false;
      const reported = /(?:他|她|它|别人|对方|机器人|模型)(?:说|自称|声明)[：:\s]*$/u;
      if (reported.test(prefix) || i > 0 && reported.test(clauses[i - 1].trim())) return false;
      return true;
    }));
  }
  function prefilter(reply, settings) {
    const body = normalize(reply.text), nameText = normalize(reply.name);
    const has = words => words.some(w => body.includes(normalize(w)));
    const words = [...settings.selfWords, "本鲸", "我这条鱼", "我这条鲸", "小鱼", "鲸鲸"];
    const self = has(words) && (/(?:我是|我叫|本鱼|本鲸|我这条|作为一条|身为一条|本人(?:也)?是(?:一)?条|大肥鱼本人)/u.test(body)
      || words.some(w => { const i = body.indexOf(normalize(w)); return i >= 0 && /^.{0,6}(?:来|为|帮|给|收到|认|自首)/u.test(body.slice(i + w.length)); }));
    const owner = has(settings.ownerWords), mention = /@[^\s@]{1,60}/u.test(body), assistant = has(settings.assistantWords);
    const name = settings.nameWords.some(w => nameText.includes(normalize(w))), low = reply.level !== null && reply.level < settings.levelBelow;
    const admission = selfIdentifiesAI(body);
    const reasons = [admission && "自述 AI 身份", self && "鱼类自称", owner && "主人称呼", mention && "@ 互动", assistant && "助手话术", name && "昵称线索", low && `低于 ${settings.levelBelow} 级`].filter(Boolean);
    return { eligible: admission || (self && (owner || assistant || name || low)) || (owner && mention && (assistant || name)) || (name && assistant && low), reasons };
  }
  globalThis.BlockSBBiliSignals = Object.freeze({ prefilter, selfIdentifiesAI });
})();
