/** Home before the bowler has a ball of their own: what the studio does, how it works and three samples to try. */
import { href } from "../../app/router";
import { useGuide } from "../../lib/queries";
import { ICC_ELBOW_SENTENCE } from "../../lib/vocabulary";
import { Eyebrow, LinkButton, Section, Skeleton } from "../../ui";
import { ActionStrip } from "../shared/ActionStrip";
import { SampleCards, TextLink } from "./homeCards";
import { useSampleBalls } from "../../lib/samples";

const NOT_MEDICAL = "This studio describes movement. It is not a medical assessment. See a physiotherapist or doctor if you have pain.";

export function FirstRun() {
  const guide = useGuide();
  const samples = useSampleBalls();
  const reviewHref = samples.reviewId ? href.ball(samples.reviewId) : null;
  const notices = guide.data?.notices.length ? guide.data.notices : [ICC_ELBOW_SENTENCE, NOT_MEDICAL];

  const how = [
    { stamp: "01 Film", body: "Film one ball on your phone, side-on, from about 10 metres away.", link: { label: "How to film", href: href.filmGuide() } },
    {
      stamp: "02 Review",
      body: "Step through the key moments and see what the camera could measure, each number with its likely range.",
      link: reviewHref ? { label: "See a sample review", href: reviewHref } : null,
    },
    { stamp: "03 Improve", body: "Pick one thing to work on, practise it with a drill, then film again to check.", link: { label: "Learn the action", href: href.learn() } },
  ];

  return (
    <div className="flex flex-col gap-16 md:gap-24">
      <section aria-labelledby="hero-title" className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
        <div className="min-w-0">
          <Eyebrow strong className="mb-4">
            Fast-bowling studio
          </Eyebrow>
          <h2 id="hero-title" className="text-display text-ink-1 [text-wrap:balance]">
            See your action.
            <br />
            Know what to work on.
          </h2>
          <p className="mt-6 max-w-[52ch] text-lg text-ink-2">
            Film a ball on your phone. The studio finds the key moments, measures what the camera can see and shows you how to improve. It all stays on this computer.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <LinkButton href={href.capture()} variant="primary" size="lg">
              Analyse a ball
            </LinkButton>
            {reviewHref ? <TextLink href={reviewHref}>Watch a sample review</TextLink> : null}
          </div>
        </div>
        <figure className="min-w-0">
          {guide.data ? (
            <ActionStrip phases={guide.data.phases} hrefFor={href.lesson} className="lg:grid-cols-3" />
          ) : guide.isError ? null : (
            <Skeleton height={280} className="rounded-card" />
          )}
          {guide.data ? (
            <figcaption className="mt-3 text-sm text-ink-3">Five moments of the action and the rhythm that links them. Open one to learn what to look for.</figcaption>
          ) : null}
        </figure>
      </section>

      <section aria-labelledby="how-title">
        <h2 id="how-title" className="mb-6 text-title text-ink-1">
          How it works
        </h2>
        <ol className="grid gap-8 md:grid-cols-3 md:gap-6">
          {how.map((s) => (
            <li key={s.stamp} className="flex flex-col gap-3 border-t border-line-1 pt-5">
              <span className="text-label text-ink-1">{s.stamp}</span>
              <p className="text-lg text-ink-2">{s.body}</p>
              {s.link ? <TextLink href={s.link.href}>{s.link.label}</TextLink> : null}
            </li>
          ))}
        </ol>
      </section>

      <Section id="samples" title="Try it with a sample" description="These balls come with the studio so you can look around first. They are not yours and never count toward your numbers.">
        <SampleCards picks={samples.picks} loading={samples.isLoading} />
      </Section>

      <footer className="flex max-w-3xl flex-col gap-1 border-t border-line-1 pt-5 text-caption text-ink-3">
        {notices.map((n) => (
          <p key={n}>{n}</p>
        ))}
        <p>
          <a href={href.help("honesty")} className="text-ink-2 underline underline-offset-4 hover:text-ink-1">
            What this means in plain words
          </a>
        </p>
      </footer>
    </div>
  );
}
