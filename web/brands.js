/* Official artwork is embedded at build time; display colors are AA's UI palette. */
(() => {
  'use strict';
  const assets = JSON.parse(document.getElementById('brand-data').textContent);
  const definitions = [
    ['openai', 'OpenAI', '#188568', ['OpenAI']],
    ['claude', 'Claude', '#c46b4d', ['Anthropic']],
    ['gemini', 'Gemini', '#4285f4', ['Gemini']],
    ['google', 'Google', '#4285f4', ['Google', 'Google DeepMind', 'Google Research', 'DeepMind']],
    ['deepseek', 'DeepSeek', '#4d6bfe', ['DeepSeek']],
    ['kimi', 'Kimi', '#4e8b43', ['Kimi', 'Moonshot', 'Moonshot AI']],
    ['qwen', 'Qwen', '#7446cb', ['Alibaba', 'Qwen', 'Alibaba/Qwen', 'Qwen/Alibaba']],
    ['mistral', 'Mistral', '#dc6515', ['Mistral', 'Mistral AI']],
    ['huggingface', 'Hugging Face', '#b58612', ['Hugging Face']],
    ['meta', 'Meta', '#087cdb', ['Meta', 'Meta AI']],
    ['zai', 'Z.ai', '#3155d9', ['Z.ai', 'Zhipu AI', 'Z.ai (Zhipu AI)']],
    ['xai', 'xAI', '#333c46', ['xAI', 'SpaceXAI']],
    ['nvidia', 'NVIDIA', '#658b13', ['NVIDIA']],
    ['amazon', 'Amazon', '#bd7700', ['Amazon']],
    ['minimax', 'MiniMax', '#e3496b', ['MiniMax']],
    ['xiaomi', 'Xiaomi', '#e86512', ['Xiaomi', 'Xiaomi Corp']],
    ['thinking-machines', 'Thinking Machines', '#bb514b', ['Thinking Machines', 'Thinkingmachines', 'Thinking Machines Lab']],
    ['cognition', 'Cognition', '#7150bb', ['Cognition']],
    ['cohere', 'Cohere', '#557c66', ['Cohere']],
    ['ibm', 'IBM', '#1261ce', ['IBM']],
    ['upstage', 'Upstage', '#7153bc', ['Upstage']],
    ['liquid', 'Liquid AI', '#c74654', ['Liquid AI']],
    ['tencent', 'Tencent', '#0052d9', ['Tencent']],
    ['allenai', 'Ai2', '#447d66', ['Allen Institute for AI']],
    ['inception', 'Inception', '#6d57b5', ['Inception', 'Inception Labs']],
    ['reka', 'Reka', '#a855bf', ['Reka', 'Reka AI']],
    ['stepfun', 'StepFun', '#2677ce', ['StepFun']],
    ['nous', 'Nous Research', '#665187', ['Nous Research']],
    ['perplexity', 'Perplexity', '#207d81', ['Perplexity']],
    ['baidu', 'Baidu', '#3158cf', ['Baidu']],
    ['bytedance', 'ByteDance', '#2779a0', ['ByteDance', 'ByteDance Seed']],
    ['cursor', 'Cursor', '#44464c', ['Cursor']],
    ['github', 'GitHub', '#414953', ['GitHub']],
  ];
  const normalize = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const aliases = new Map();
  for (const [id, name, color, providers] of definitions) {
    const brand = {id, name, color, tint: color + '0c', ...assets[id]};
    for (const provider of providers) aliases.set(normalize(provider), brand);
  }
  function forModel(model) {
    const provider = model.provider || '';
    if (/^gemini\b/i.test(model.foundation_name || model.name)) return aliases.get('gemini');
    return aliases.get(normalize(provider)) || {id: 'unverified', name: provider, color: '#858679', tint: '#8586790c'};
  }
  window.AABrands = {forModel};
})();
