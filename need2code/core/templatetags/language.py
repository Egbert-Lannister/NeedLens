from django import template

register = template.Library()


@register.simple_tag(takes_context=True)
def t(context, chinese, english):
    request = context.get("request")
    return english if request and request.session.get("language") == "en" else chinese
