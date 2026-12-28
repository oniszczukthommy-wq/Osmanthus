"""Provider selection for new requests. Old jobs never change vendors on resume."""
import copy
import os
import happyshrimp
import reference_audio


def capabilities():
    return {'default_provider': 'bailian', 'providers': {
        'bailian': {'model': happyshrimp.MODEL, 'configured': happyshrimp.configured()},
        'yinchao': {'model': 'v4.5', 'configured': bool(os.getenv('YINCHAO_API_KEY'))},
    }}


def is_bailian(value):
    return value.get('provider') == 'bailian' or value.get('model') == happyshrimp.MODEL


def require(value):
    if is_bailian(value):
        if not happyshrimp.configured():
            raise ValueError('请先配置百炼音乐的北京业务空间和 API Key，或手动切换至音潮')
    elif not os.environ.get('YINCHAO_API_KEY') or (
        not value.get('instrumental') and not value.get('lyrics') and not os.environ.get('DEEPSEEK_API_KEY')
    ):
        raise ValueError('本机生成服务尚未配置')


def options(value):
    return {k: copy.deepcopy(value[k]) for k in ('provider', 'duration_seconds', 'reference', 'extra_references') if k in value}


def validate(body, fields, instrumental):
    # Missing provider denotes an existing legacy client or saved request.
    provider = body.get('provider', 'yinchao')
    if provider not in ('bailian', 'yinchao'):
        raise ValueError('请选择音乐模型')
    if 'provider' in body:
        fields['provider'] = provider
    if 'duration_seconds' in body:
        duration = body['duration_seconds']
        if provider != 'bailian' or type(duration) is not int or not 10 <= duration <= 600:
            raise ValueError('百炼目标时长需为 10～600 秒的整数')
        fields['duration_seconds'] = duration
    extras = body.get('extra_references', [])
    if not isinstance(extras, list) or len(extras) > 2 or (extras and (provider != 'bailian' or 'reference' not in body)):
        raise ValueError('百炼最多可选三段参考音频，音潮仅支持一段')
    if 'reference' in body:
        if instrumental and provider == 'yinchao':
            raise ValueError('参考曲仅支持有人声的歌曲，请关闭纯音乐')
        refs = [reference_audio.validate(ref, provider) for ref in [body['reference'], *extras]]
        if instrumental and any(ref.get('mode') == 'vocal' for ref in refs):
            raise ValueError('纯音乐不能参考人声，请更换参考用途')
        fields['reference'] = refs[0]
        if extras:
            fields['extra_references'] = refs[1:]


def check_files(root, value):
    if 'reference' in value:
        for ref in [value['reference'], *value.get('extra_references', [])]:
            reference_audio.read_audio(root, ref)


def prompts(batch):
    duration = batch.get('duration_seconds')
    parts = [batch['brief'], '风格与配器：' + batch['style']]
    if batch.get('instrumental'):
        parts.append('纯器乐音乐，不含人声、说唱或哼唱。')
    else:
        parts.append('演唱音色：' + batch['voice'])
        parts.append('按所给歌词演唱，段落标签不唱出。' if batch.get('lyrics') else '为这一主题写原创歌词并演唱，副歌有清晰的记忆点。')
    if 'reference' in batch:
        roles = {'melody': '旋律走向与节奏动机', 'style': '曲风与氛围', 'vocal': '演唱音色和咬字',
                 'arrange': '编曲层次和乐器搭配'}
        for position, ref in enumerate([batch['reference'], *batch.get('extra_references', [])], 1):
            parts.append(f"音频{position}用于参考{roles[ref['mode']]}，不要照搬其中的歌词。")
    if duration:
        parts.append(f'目标总时长 {duration} 秒，请合理分配各段时长，自然收尾。')
    base = '\n'.join(parts)
    return {'A': {'prompt': base, 'strategy': 'baseline', 'skill_source': None},
            'B': {'prompt': base + '\n保留指定风格和限制，用不同的旋律动机与节奏重音，让主段和高潮有更鲜明的层次。',
                  'strategy': 'alternate_melody', 'skill_source': None}}
