// Phone helpers (LG-FR-55: customer phone numbers are masked in the app).

/// Masked phone for display. The server already masks
/// (`customer_phone_masked`, e.g. `+62 812-****-5678`); as defence in depth
/// an unmasked number is masked locally so a full number is never shown.
String displayPhone(String? masked) {
  if (masked == null || masked.trim().isEmpty) return '–';
  return maskPhone(masked.trim());
}

String maskPhone(String phone) {
  if (phone.contains('*')) return phone;
  final String digits = phone.replaceAll(RegExp(r'\D'), '');
  if (digits.length < 8) return '****';
  final String last4 = digits.substring(digits.length - 4);
  String prefix = '';
  String national = digits;
  if (digits.startsWith('62')) {
    prefix = '+62 ';
    national = digits.substring(2);
  } else if (digits.startsWith('0')) {
    prefix = '0';
    national = digits.substring(1);
  }
  final String head = national.length >= 3 ? national.substring(0, 3) : national;
  return '$prefix$head-****-$last4';
}

/// Only contact URIs of the kinds promised by
/// `POST /driver/stops/{id}/contact` are launched (`tel:` or WhatsApp).
bool isAllowedContactUri(String uri) {
  final Uri? u = Uri.tryParse(uri);
  if (u == null) return false;
  switch (u.scheme) {
    case 'tel':
      return true;
    case 'https':
      return u.host == 'wa.me' || u.host == 'api.whatsapp.com';
    case 'whatsapp':
      return true;
    default:
      return false;
  }
}
