"""An inert, autoescaped snapshot survives HTMX's no-script HTML policy."""

import json

from django import template
from django.core.serializers.json import DjangoJSONEncoder

register = template.Library()


@register.filter
def canvas_json(value):
    # Return a normal string: Django must HTML-escape every untrusted field.
    return json.dumps(value, cls=DjangoJSONEncoder, ensure_ascii=False)
