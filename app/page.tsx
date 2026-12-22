import Link from "next/link";
import { ArrowRight, Compass, MapPin, ShieldCheck } from "lucide-react";

export default function HomePage() {
  return (
    <div className="dashboard-page">
      <section className="welcome-card">
        <div className="welcome-copy">
          <span className="eyebrow">PROSPECÇÃO LOCAL</span>
          <h1>Sua prospecção começa aqui</h1>
          <p>Encontre negócios da sua região e descubra quais podem se beneficiar de um site melhor.</p>
          <Link className="button button-primary" href="/buscar">
            <Compass aria-hidden="true" size={17} />
            Explorar negócios
            <ArrowRight aria-hidden="true" size={16} />
          </Link>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="map-pin"><MapPin size={28} strokeWidth={1.8} /></div>
          <span className="art-dot dot-one" />
          <span className="art-dot dot-two" />
        </div>
      </section>

      <section className="section-heading">
        <div>
          <span className="eyebrow">COMECE EM TRÊS ETAPAS</span>
          <h2>Um fluxo simples, no seu ritmo</h2>
        </div>
        <span className="local-badge"><ShieldCheck size={15} /> Seus dados ficam neste computador</span>
      </section>

      <div className="steps-grid">
        <article className="step-card">
          <span className="step-number">01</span>
          <div className="step-icon step-blue"><Compass size={20} /></div>
          <h3>Escolha uma região</h3>
          <p>Busque um bairro ou marque as coordenadas para encontrar negócios próximos.</p>
        </article>
        <article className="step-card">
          <span className="step-number">02</span>
          <div className="step-icon step-green"><ShieldCheck size={20} /></div>
          <h3>Veja as oportunidades</h3>
          <p>Entenda quais negócios têm mais sinais de que precisam de uma presença digital.</p>
        </article>
        <article className="step-card">
          <span className="step-number">03</span>
          <div className="step-icon step-orange"><ArrowRight size={20} /></div>
          <h3>Organize seu próximo passo</h3>
          <p>Guarde leads e acompanhe cada conversa com cuidado e sem envios automáticos.</p>
        </article>
      </div>
    </div>
  );
}

