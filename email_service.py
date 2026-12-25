from email.message import EmailMessage
import html
import os
import smtplib

from dotenv import load_dotenv

CURRENCY_SYMBOLS = {
    "INR": "₹",
    "USD": "$",
    "EUR": "€",
    "GBP": "£",
}


def format_email_money(amount: float, currency_code: str = "INR") -> str:
    code = (currency_code or "INR").upper()
    symbol = CURRENCY_SYMBOLS.get(code, f"{code} ")
    return f"{symbol}{float(amount):,.2f}"


def get_smtp_config() -> tuple[str, int, str, str, str]:
    smtp_host = os.getenv("SMTP_HOST", "").strip()
    smtp_user = os.getenv("SMTP_USER", "").strip()
    smtp_pass = os.getenv("SMTP_PASS", "").strip().replace(" ", "")
    smtp_from = os.getenv("SMTP_FROM", smtp_user).strip()
    smtp_port_raw = os.getenv("SMTP_PORT", "587").strip()

    if not (smtp_host and smtp_user and smtp_pass and smtp_from):
        load_dotenv(override=True)
        smtp_host = os.getenv("SMTP_HOST", "").strip()
        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_pass = os.getenv("SMTP_PASS", "").strip().replace(" ", "")
        smtp_from = os.getenv("SMTP_FROM", smtp_user).strip()
        smtp_port_raw = os.getenv("SMTP_PORT", "587").strip()

    if not (smtp_host and smtp_user and smtp_pass and smtp_from):
        raise RuntimeError(
            "Email service is not configured. Add SMTP_HOST, SMTP_USER, and SMTP_PASS to .env to send emails."
        )

    try:
        smtp_port = int(smtp_port_raw)
    except ValueError:
        smtp_port = 587

    return smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from


def send_email(
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
) -> bool:
    """Send a multipart plain-text + HTML email via configured SMTP settings."""
    smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from = get_smtp_config()

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = smtp_from
    msg["To"] = to_email
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    try:
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
                server.starttls()
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        return True
    except Exception as exc:
        raise RuntimeError(
            "Unable to deliver email. Please verify SMTP_HOST, SMTP_USER, and Gmail App Password in .env."
        ) from exc


def build_budget_alert_email(
    user_name: str,
    category: str,
    period: str,
    spent: float,
    budget: float,
    pct: float,
    threshold: int,
    currency: str = "INR",
) -> tuple[str, str, str]:
    is_exceeded = threshold >= 100
    badge_bg = "#fef2f2" if is_exceeded else "#fffbeb"
    badge_border = "#fecaca" if is_exceeded else "#fde68a"
    accent_color = "#dc2626" if is_exceeded else "#d97706"
    status_label = "Budget Exceeded (100%+)" if is_exceeded else "Budget Warning (80%+)"
    emoji = "🚨" if is_exceeded else "⚠️"

    spent_str = format_email_money(spent, currency)
    budget_str = format_email_money(budget, currency)
    diff = spent - budget
    diff_line = (
        f"Over budget by {format_email_money(diff, currency)}"
        if diff > 0
        else f"Remaining budget: {format_email_money(abs(diff), currency)}"
    )

    subject = f"{emoji} ExpenseAI {status_label}: {category} ({period})"
    plain_text = (
        f"Hi {user_name},\n\n"
        f"{status_label} for {category} in {period}.\n"
        f"Spent: {spent_str} / {budget_str} ({pct:.1f}%)\n"
        f"{diff_line}\n\n"
        f"You can manage budget alerts anytime in your ExpenseAI Profile settings.\n"
    )
    html_body = f"""
    <div style="font-family: Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 14px; background: #ffffff;">
      <div style="padding: 14px 16px; border-radius: 10px; background: {badge_bg}; border: 1px solid {badge_border}; margin-bottom: 18px;">
        <p style="margin: 0; font-size: 13px; font-weight: bold; color: {accent_color};">
          {emoji} {html.escape(status_label)}
        </p>
        <h2 style="margin: 6px 0 0; font-size: 20px; color: #111827;">
          {html.escape(category)} · {html.escape(period)}
        </h2>
      </div>
      <p style="color: #374151; font-size: 14px;">Hi {html.escape(user_name)},</p>
      <p style="color: #374151; font-size: 14px; line-height: 1.5;">
        Your <strong>{html.escape(category)}</strong> spending has reached
        <strong style="color: {accent_color};">{pct:.1f}%</strong> of your monthly budget.
      </p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
        <tr>
          <td style="padding: 10px; background: #f9fafb; border: 1px solid #e5e7eb; color: #6b7280;">Spent So Far</td>
          <td style="padding: 10px; background: #f9fafb; border: 1px solid #e5e7eb; font-weight: bold; text-align: right; color: {accent_color};">{html.escape(spent_str)}</td>
        </tr>
        <tr>
          <td style="padding: 10px; border: 1px solid #e5e7eb; color: #6b7280;">Monthly Budget</td>
          <td style="padding: 10px; border: 1px solid #e5e7eb; font-weight: bold; text-align: right; color: #111827;">{html.escape(budget_str)}</td>
        </tr>
        <tr>
          <td style="padding: 10px; background: #f9fafb; border: 1px solid #e5e7eb; color: #6b7280;">Status</td>
          <td style="padding: 10px; background: #f9fafb; border: 1px solid #e5e7eb; font-weight: bold; text-align: right; color: #111827;">{html.escape(diff_line)}</td>
        </tr>
      </table>
      <p style="color: #6b7280; font-size: 12px; margin-top: 16px;">
        You can disable email budget alerts anytime from your ExpenseAI Profile settings.
      </p>
    </div>
    """
    return subject, plain_text, html_body


def build_monthly_digest_email(
    user_name: str,
    month_label: str,
    total_spend: float,
    monthly_budget: float,
    tx_count: int,
    categories: list[dict],
    wallets: list[dict],
    merchants: list[dict],
    currency: str = "INR",
) -> tuple[str, str, str]:
    total_str = format_email_money(total_spend, currency)
    budget_str = (
        format_email_money(monthly_budget, currency)
        if monthly_budget > 0
        else "Not Set"
    )
    remaining = monthly_budget - total_spend if monthly_budget > 0 else 0.0
    remaining_str = (
        format_email_money(remaining, currency)
        if monthly_budget > 0
        else "—"
    )

    subject = f"📊 ExpenseAI Monthly Spending Digest: {month_label} ({total_str})"

    cat_lines = "\n".join(
        f"  - {c['name']}: {format_email_money(c['amount'], currency)} ({c['count']} txs)"
        for c in categories[:8]
    ) or "  - No category expenses"
    plain_text = (
        f"Hi {user_name},\n\n"
        f"Here is your ExpenseAI spending summary for {month_label}:\n"
        f"Total Spending: {total_str} ({tx_count} transactions)\n"
        f"Monthly Budget: {budget_str}\n"
        f"Remaining Budget: {remaining_str}\n\n"
        f"Top Categories:\n{cat_lines}\n"
    )

    cat_rows_html = "".join(
        f"""
        <tr>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; color: #1f2937;">{html.escape(c['name'])}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; color: #6b7280; text-align: center;">{c['count']}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; font-weight: bold; color: #111827; text-align: right;">{html.escape(format_email_money(c['amount'], currency))}</td>
        </tr>
        """
        for c in categories[:8]
    ) or '<tr><td colspan="3" style="padding: 10px; color: #6b7280;">No expenses recorded for this month.</td></tr>'

    wallet_rows_html = "".join(
        f"""
        <tr>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; color: #1f2937;">{html.escape(w['name'])}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; color: #6b7280; text-align: center;">{w['count']}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; font-weight: bold; color: #111827; text-align: right;">{html.escape(format_email_money(w['amount'], currency))}</td>
        </tr>
        """
        for w in wallets[:6]
    )

    merchant_rows_html = "".join(
        f"""
        <tr>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; color: #1f2937;">{html.escape(m['name'])}</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; color: #6b7280; text-align: center;">{m['count']}x</td>
          <td style="padding: 8px 10px; border-bottom: 1px solid #e5e7eb; font-weight: bold; color: #111827; text-align: right;">{html.escape(format_email_money(m['total_amount'], currency))}</td>
        </tr>
        """
        for m in merchants[:5]
    )

    remaining_color = "#dc2626" if (monthly_budget > 0 and remaining < 0) else "#059669"

    html_body = f"""
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 14px; background: #ffffff;">
      <div style="padding-bottom: 16px; border-bottom: 1px solid #e5e7eb; margin-bottom: 18px;">
        <h2 style="margin: 0; color: #1e3a8a; font-size: 22px;">ExpenseAI Monthly Digest</h2>
        <p style="margin: 4px 0 0; color: #6b7280; font-size: 13px;">{html.escape(month_label)} · Prepared for {html.escape(user_name)}</p>
      </div>

      <table style="width: 100%; border-collapse: separate; border-spacing: 8px; margin-bottom: 18px;">
        <tr>
          <td style="padding: 12px; background: #eff6ff; border-radius: 10px; width: 33%;">
            <div style="font-size: 11px; color: #3b82f6; font-weight: bold;">TOTAL SPENT</div>
            <div style="font-size: 18px; font-weight: bold; color: #1e40af; margin-top: 4px;">{html.escape(total_str)}</div>
            <div style="font-size: 11px; color: #6b7280; margin-top: 2px;">{tx_count} transactions</div>
          </td>
          <td style="padding: 12px; background: #f3f4f6; border-radius: 10px; width: 33%;">
            <div style="font-size: 11px; color: #4b5563; font-weight: bold;">MONTHLY BUDGET</div>
            <div style="font-size: 18px; font-weight: bold; color: #111827; margin-top: 4px;">{html.escape(budget_str)}</div>
          </td>
          <td style="padding: 12px; background: #f9fafb; border-radius: 10px; width: 33%;">
            <div style="font-size: 11px; color: #4b5563; font-weight: bold;">REMAINING</div>
            <div style="font-size: 18px; font-weight: bold; color: {remaining_color}; margin-top: 4px;">{html.escape(remaining_str)}</div>
          </td>
        </tr>
      </table>

      <h3 style="margin: 18px 0 8px; font-size: 15px; color: #111827;">Category Breakdown</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="background: #f9fafb; color: #6b7280;">
            <th style="padding: 8px 10px; text-align: left;">Category</th>
            <th style="padding: 8px 10px; text-align: center;">Count</th>
            <th style="padding: 8px 10px; text-align: right;">Amount</th>
          </tr>
        </thead>
        <tbody>{cat_rows_html}</tbody>
      </table>

      {f'''
      <h3 style="margin: 20px 0 8px; font-size: 15px; color: #111827;">Payment Methods</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="background: #f9fafb; color: #6b7280;">
            <th style="padding: 8px 10px; text-align: left;">Wallet</th>
            <th style="padding: 8px 10px; text-align: center;">Count</th>
            <th style="padding: 8px 10px; text-align: right;">Amount</th>
          </tr>
        </thead>
        <tbody>{wallet_rows_html}</tbody>
      </table>
      ''' if wallets else ''}

      {f'''
      <h3 style="margin: 20px 0 8px; font-size: 15px; color: #111827;">Top Merchants</h3>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="background: #f9fafb; color: #6b7280;">
            <th style="padding: 8px 10px; text-align: left;">Merchant</th>
            <th style="padding: 8px 10px; text-align: center;">Visits</th>
            <th style="padding: 8px 10px; text-align: right;">Total</th>
          </tr>
        </thead>
        <tbody>{merchant_rows_html}</tbody>
      </table>
      ''' if merchants else ''}

      <p style="margin-top: 22px; color: #9ca3af; font-size: 11px; text-align: center;">
        Sent from your ExpenseAI personal finance workspace.
      </p>
    </div>
    """
    return subject, plain_text, html_body
