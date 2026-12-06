import styles from "./agent-workspace.module.css";

export const crew = {
  rex:{name:"Rex",role:"Treasury coordinator",anchor:"agent-rex",packet:"Review",sprite:"rex"},
  buyer:{name:"Basket buyer",role:"Trade worker",anchor:"buyer-review-title",packet:"Sale checks",sprite:"buyer"},
  treasury:{name:"Treasury",role:"Payout rules",anchor:"treasury-agent-title",packet:"Payout checks",sprite:"treasury"},
  delivery:{name:"Delivery tracker",role:"Cross-chain receipts",anchor:"agent-delivery",packet:"Transfer status",sprite:"delivery"},
} as const;

export type CrewMember = keyof typeof crew;

export function AgentCrew({selected,working,times}:{
  selected:CrewMember; working:boolean; times:Partial<Record<CrewMember,number>>;
}) {
  return <nav className={styles.scene} aria-label="Treasury crew">
    {(Object.keys(crew) as CrewMember[]).map(member=>{
      const info = crew[member];
      return <a key={member} className={styles.character} href={"#"+info.anchor} data-member={member}
        data-working={working && member==="rex"} aria-label={info.name} aria-current={selected===member ? "page" : undefined}>
        <span className={styles.stage}>
          <img src={`/art/agents/${info.sprite}.webp`} alt="" width={160} height={160} className={styles.sprite} decoding="async"/>
        </span>
        <strong>{info.name}</strong>
        <small>{info.role}</small>
        <span className={styles.connector} aria-hidden="true">
          {times[member]!==undefined && <i key={times[member]} className={styles.packet}/>}
        </span>
        <span className={styles.packetLabel} aria-hidden="true">{info.packet}</span>
      </a>;
    })}
  </nav>;
}
