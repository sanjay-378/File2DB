import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Database, FileSpreadsheet, History, Table2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import "./landing.css";

const examples = [
  {
    file: "orders.csv",
    table: "orders",
    columns: ["order_id", "customer", "total"],
    rows: [["1048", "Northstar Co.", "245.00"], ["1049", "Studio Finch", "89.50"], ["1050", "Forma Goods", "320.00"]],
  },
  {
    file: "products.xlsx",
    table: "products",
    columns: ["sku", "product", "price"],
    rows: [["A-204", "Desk lamp", "48.00"], ["B-115", "Notebook", "12.50"], ["C-320", "Pen set", "18.00"]],
  },
];

const steps = [
  { icon: FileSpreadsheet, title: "Add your files", body: "Upload CSV or Excel files. Import each sheet in a workbook into its own table." },
  { icon: Table2, title: "Review the preview", body: "Check the detected column types and the first 50 rows before you import." },
  { icon: History, title: "Track the import", body: "See which files finished, review row errors, and revisit the results in your import history." },
];

export default function Landing() {
  const [exampleIndex, setExampleIndex] = useState(0);
  const example = examples[exampleIndex];
  const reducedMotion = useReducedMotion();

  return (
    <div className="landing">
      <header className="landing-header">
        <div className="landing-wrap landing-nav">
          <Link to="/" className="landing-brand">
            <span><Database size={19} aria-hidden="true" /></span> File2DB
          </Link>
          <nav aria-label="Main navigation">
            <a className="landing-workflow-link" href="#workflow">How it works</a>
            <Link to="/login">Log in</Link>
            <Link to="/register" className="landing-button landing-button-small">Get started <ArrowRight size={16} aria-hidden="true" /></Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="landing-wrap landing-hero" aria-labelledby="landing-title">
          <div className="landing-intro">
            <h1 id="landing-title">From spreadsheet <span>to database.</span></h1>
            <p>Turn CSV and Excel files into SQLite tables. Preview your data, import multiple files, and see exactly what made it through.</p>
            <div className="landing-actions">
              <Link to="/register" className="landing-button">Start importing <ArrowRight size={19} aria-hidden="true" /></Link>
              <a href="#workflow" className="landing-secondary">See how it works</a>
            </div>
            <div className="landing-note"><Check size={16} aria-hidden="true" /> Local SQLite storage. No database server required.</div>
          </div>

          <div className="landing-preview">
            <div className="landing-preview-header">
              <span><Table2 size={18} aria-hidden="true" /> Import preview</span>
              <span className="landing-preview-label">Sample data</span>
            </div>
            <div className="landing-preview-body">
              <div className="landing-examples" role="group" aria-label="Choose a sample file">
                {examples.map((item, index) => (
                  <button key={item.file} type="button" aria-pressed={exampleIndex === index} onClick={() => setExampleIndex(index)}>
                    <FileSpreadsheet size={16} aria-hidden="true" /> {item.file}
                  </button>
                ))}
              </div>
              <div aria-live="polite">
                <motion.div key={example.file}
                  initial={reducedMotion ? false : { opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24, ease: "easeOut" }}
                >
                  <div className="landing-destination"><Database size={16} aria-hidden="true" /> SQLite <ArrowRight size={14} aria-hidden="true" /> <strong>{example.table}</strong></div>
                  <div className="landing-table-frame">
                    <table aria-label={`Preview of ${example.file}`}>
                      <thead><tr>{example.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                      <tbody>{example.rows.map((row) => <tr key={row[0]}>{row.map((value, index) => <td key={example.columns[index]}>{value}</td>)}</tr>)}</tbody>
                    </table>
                  </div>
                </motion.div>
              </div>
            </div>
          </div>
        </section>

        <section id="workflow" className="landing-workflow">
          <div className="landing-wrap">
            <h2>How it works</h2>
            <div className="landing-steps">
              {steps.map(({ icon: Icon, title, body }, index) => (
                <motion.article key={title}
                  initial={reducedMotion ? false : { opacity: 0, y: 14 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: reducedMotion ? 0 : 0.4, delay: reducedMotion ? 0 : index * 0.07 }}
                >
                  <Icon size={21} aria-hidden="true" />
                  <h3>{title}</h3>
                  <p>{body}</p>
                </motion.article>
              ))}
            </div>
          </div>
        </section>
      </main>
      <footer className="landing-wrap landing-footer">
        <span>File2DB</span>
        <Link to="/register">Start importing <ArrowRight size={16} aria-hidden="true" /></Link>
      </footer>
    </div>
  );
}
