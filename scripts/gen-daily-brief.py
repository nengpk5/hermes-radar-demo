import json, datetime

news = json.load(open('public/data/news.json', encoding='utf-8'))
top = sorted(news, key=lambda x: (-(x.get('heat_score') or 0)))[:3]
today = datetime.date.today()
date_th = str(today.day) + ' ' + today.strftime('%b %Y')
brief = {
    'date_th': date_th,
    'headline_th': 'สรุปข่าว AI วันนี้: ' + top[0]['title_th'][:80],
    'trend_th': 'เทรนด์เด่นวันนี้: ' + top[0].get('tag', 'AI') + ' และ ' + top[1].get('tag', 'AI'),
    'top_stories': [
        {
            'title_th': t['title_th'],
            'url': t['url'],
            'vendor': t.get('vendor', 'AI'),
            'why_it_matters': t.get('summary_th', '')[:160],
        }
        for t in top
    ],
}
json.dump(brief, open('public/data/daily_brief.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print('WROTE daily_brief.json with', len(top), 'stories')
