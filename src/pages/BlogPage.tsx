import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLang, t as tt, tr } from '../i18n';
import { useSeo } from '../seo/useSeo';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { dateShort } from '../lib/format';
import { findPost, POSTS, type Block, type Post } from '../blog/posts';
import { track } from '../analytics';
import { NotFoundPage } from './NotFoundPage';

/** /{lang}/blog — список гайдов и разборов */
export function BlogPage() {
  useSeo({ kind: 'blog' });
  const { lang } = useLang();
  const posts = [...POSTS].sort((a, b) => b.published.localeCompare(a.published));
  return (
    <div className="phone-fit">
      <div className="phone-scroll mx-auto w-full max-w-3xl">
        <h1 className="font-display text-2xl font-semibold uppercase tracking-[0.02em] text-white sm:text-3xl">{tt("Блог CS2 Pick'Em: гайды и разборы")}</h1>
        <p className="mt-1 text-sm text-fog">{tt("Стратегии Pick'Em для турниров Counter-Strike 2, разборы правил и призов.")}</p>
        <div className="mt-4 space-y-3">
          {posts.map((p) => {
            const x = p.i18n[lang];
            return (
              <article key={p.slug} className="rounded-md border border-line bg-[#11161F] p-4 transition-colors hover:border-gold/50">
                <PostMeta post={p} tag={x.tag} />
                <h2 className="mt-1.5 font-display text-lg font-semibold text-white sm:text-xl">
                  <Link to={`/blog/${p.slug}`} className="hover:text-gold">{x.title}</Link>
                </h2>
                <p className="mt-1 text-[14px] leading-relaxed text-fog">{x.description}</p>
                <Link to={`/blog/${p.slug}`} className="mt-2 inline-block text-[13px] font-semibold text-gold hover:underline">{tt('Читать →')}</Link>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PostMeta({ post, tag }: { post: Post; tag: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-mute">
      <span className="rounded-sm border border-gold/40 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-gold">{tag}</span>
      <time dateTime={post.published}>{dateShort(post.published)}</time>
      <span aria-hidden>·</span>
      <span>{tt("Редакция CS2 Pick'Em Club")}</span>
      <span aria-hidden>·</span>
      <span className="num">{tt('{n} мин чтения', { n: post.readMinutes })}</span>
    </div>
  );
}

/** Перелинковка: ближайший открытый турнир + страница создания прогноза */
function PickemCta() {
  const list = useAsync(() => api.listTournaments(), []);
  const open = (list.data ?? [])
    .filter((t) => (t.status === 'upcoming' || t.status === 'live') && !t.is_vip)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  return (
    <aside className="mt-6 rounded-md border border-gold/40 bg-gold/[0.06] p-4">
      <div className="font-display text-lg font-semibold uppercase text-white">{tt('Проверьте стратегию на деле')}</div>
      <p className="mt-1 text-[14px] text-fog">{tt("Соберите Pick'Em на ближайший турнир Counter-Strike 2 — сетку можно менять до дедлайна этапа.")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {open && (
          <Link to={`/tournaments/${open.slug}`} className="inline-flex h-10 items-center rounded bg-gold px-4 text-[13px] font-bold uppercase tracking-[0.04em] text-ink hover:brightness-110">
            {tr('Собрать прогноз: {name}', { name: open.name })}
          </Link>
        )}
        <Link to="/" className="inline-flex h-10 items-center rounded border border-line px-4 text-[13px] font-semibold text-fog hover:border-gold/60 hover:text-white">
          {tt('Все турниры')}
        </Link>
      </div>
    </aside>
  );
}

function renderBlock(b: Block, i: number) {
  switch (b.t) {
    case 'h2':
      return <h2 key={i} className="mt-6 font-display text-xl font-semibold text-white">{b.text}</h2>;
    case 'h3':
      return <h3 key={i} className="mt-4 font-display text-lg font-semibold text-white">{b.text}</h3>;
    case 'ul':
      return (
        <ul key={i} className="mt-3 list-disc space-y-1 pl-5 marker:text-gold">
          {b.items.map((x, j) => <li key={j}>{x}</li>)}
        </ul>
      );
    case 'cta':
      return <PickemCta key={i} />;
    default:
      return <p key={i} className="mt-3">{b.text}</p>;
  }
}

/** /{lang}/blog/{slug} — статья: один h1, дата, автор, время чтения, Article JSON-LD */
export function BlogPostPage() {
  const { slug = '' } = useParams();
  const { lang } = useLang();
  const post = findPost(slug);
  const x = post?.i18n[lang];
  useSeo(post && x ? { kind: 'post', post: { slug: post.slug, title: x.title, description: x.description, published: post.published, modified: post.modified, tag: x.tag } } : { kind: 'notfound' });
  useEffect(() => {
    if (post && x) track('view_blog_article', { article_slug: post.slug, article_title: x.title, language: lang });
  }, [post, x, lang]);
  if (!post || !x) return <NotFoundPage />;
  return (
    <div className="phone-fit">
      <article className="phone-scroll mx-auto w-full max-w-3xl rounded-md border border-line bg-[#11161F] p-4 text-[15px] leading-relaxed text-fog sm:p-6">
        <nav aria-label={tt('Навигация')} className="text-[12px] text-mute">
          <Link to="/blog" className="hover:text-white">{tt('Блог')}</Link> / <span className="text-fog">{x.tag}</span>
        </nav>
        <h1 className="mt-2 font-display text-2xl font-semibold leading-tight text-white sm:text-3xl">{x.title}</h1>
        <div className="mt-2"><PostMeta post={post} tag={x.tag} /></div>
        <p className="mt-4 text-[16px] text-white/90">{x.description}</p>
        {x.body.map(renderBlock)}
      </article>
    </div>
  );
}
