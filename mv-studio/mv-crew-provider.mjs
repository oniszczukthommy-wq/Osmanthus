// Only this read-only crew endpoint may use the dedicated credential.
// No generic music/image/video keys, endpoints or client-specified models.
export function crewConnection(environment, {key, model} = {}) {
  if (environment.MV_CREW_ENABLED === '0') return null;
  const offline = environment.MV_DISABLE_MODELS === '1';
  const token = environment.MV_CREW_BAILIAN_KEY?.trim();
  if (token && (!offline || environment.MV_CREW_ENABLED === '1')) {
    const director = environment.MV_CREW_DIRECTOR_MODEL?.trim() || 'qwen4-max';
    const camera = environment.MV_CREW_CAMERA_MODEL?.trim() || 'qwen3.8-max';
    const edit = environment.MV_CREW_EDIT_MODEL?.trim() || 'qwen3.8-flash';
    const models = {director,camera,edit};
    if (!Object.values(models).every(id=>/^qwen[a-z0-9._-]{1,79}$/i.test(id))) return null;
    return {service:'bailian',key:token,models,
      url:'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'};
  }
  if (offline || !key?.trim()) return null;
  return {service:'deepseek',key,models:{director:model,camera:model,edit:model},
    url:'https://api.deepseek.com/chat/completions'};
}

// Return only provider identifiers and non-negative token counters. Never
// forward arbitrary upstream response metadata, raw headers or error bodies.
export function crewReceipt(role, connection, response, body) {
  const safe = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(id)
    && !id.includes(connection.key) && !/^sk-/i.test(id);
  const ids = [response.headers?.get('x-request-id'), response.headers?.get('x-dashscope-request-id'), body.id, body.request_id];
  const usage = {};
  for (const field of ['prompt_tokens','completion_tokens','total_tokens']) {
    const n = body.usage?.[field];
    if (Number.isSafeInteger(n) && n >= 0) usage[field] = n;
  }
  return {role,model:safe(body.model)?body.model:connection.models[role],requestId:ids.find(safe)??null,usage};
}
