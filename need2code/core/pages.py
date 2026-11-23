from cryptography.exceptions import InvalidTag
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.db import IntegrityError
from django.shortcuts import redirect, render
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_http_methods

from .forms import ProjectForm, SignupForm
from .models import User
from .settings_service import public_settings, update_settings


@require_http_methods(["POST"])
def language(request):
    request.session["language"] = "en" if request.POST.get("language") == "en" else "zh"
    target = request.POST.get("next", "/")
    return redirect(
        target if url_has_allowed_host_and_scheme(target, {request.get_host()}) else "/"
    )


@require_http_methods(["GET", "POST"])
def signup_page(request):
    form = SignupForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        user = User(email=form.cleaned_data["email"], name=form.cleaned_data["name"])
        user.set_password(form.cleaned_data["password"])
        try:
            user.save()
        except IntegrityError:
            form.add_error("email", "An account already exists.")
        else:
            login(request, user, backend="need2code.core.auth.LegacyBackend")
            return redirect("/dashboard")
    return render(request, "signup.html", {"form": form})


@login_required
@require_http_methods(["GET", "POST"])
def new_project(request):
    form = ProjectForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        project = form.save(commit=False)
        project.userId = request.user
        project.save()
        return redirect("/projects/" + project.pk)
    return render(request, "new_project.html", {"form": form})


@login_required
@require_http_methods(["GET", "POST"])
def settings_page(request):
    error = ""
    saved = False
    if request.method == "POST":
        data = request.POST.dict()
        # An empty password control leaves the existing key unchanged.
        for key in (
            "llm_api_key",
            "tavily_api_key",
            "firecrawl_api_key",
            "github_token",
            "embedding_api_key",
        ):
            if not data.get(key):
                data.pop(key, None)
            if data.get("clear_" + key) == "on":
                data["clear_" + key] = True
        try:
            if "embedding_batch_size" in data:
                try:
                    data["embedding_batch_size"] = int(data["embedding_batch_size"])
                except (TypeError, ValueError):
                    raise ValueError(
                        "每批文本数须为 1–32 的整数。 / Texts per batch must be a whole number from 1 to 32."
                    ) from None
            update_settings(request.user.pk, data)
            request.user.refresh_from_db()
            saved = True
        except (ValueError, InvalidTag) as exc:
            error = str(exc)
    try:
        settings = public_settings(request.user)
    except (ValueError, InvalidTag):
        settings = {}
        error = "Credential encryption key is missing or invalid."
    return render(
        request,
        "settings.html",
        {
            "settings": settings,
            "error": error,
            "saved": saved,
            "reasoning_efforts": ("low", "medium", "high"),
        },
    )
