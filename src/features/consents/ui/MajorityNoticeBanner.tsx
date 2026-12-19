import { ButtonLink } from "@/shared/ui/Button";
import { it } from "@/shared/i18n/it";
import styles from "./MajorityNoticeBanner.module.css";

type Props = {
  href?: string;
};

export function MajorityNoticeBanner({ href = "/area/consensi" }: Props) {
  return (
    <section className={styles.banner} role="status">
      <h2 className={styles.title}>{it.majorityBannerTitle}</h2>
      <p className={styles.body}>{it.majorityBannerBody}</p>
      <ButtonLink href={href} icon="privacy">
        {it.majorityBannerCta}
      </ButtonLink>
    </section>
  );
}
