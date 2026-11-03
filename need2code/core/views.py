from functools import wraps

from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.decorators import login_required
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods

from .http import ApiError, api_errors, read_json
from .models import Project, User, ValidationRun


def api_user(view):
    @wraps(view)
    def wrapped(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse({"error": "Authentication required"}, status=401)
        return view(request, *args, **kwargs)

    return api_errors(wrapped)


def payload(request):
    return read_json(request)


@require_http_methods(["GET", "POST"])
def sign_in(request):
    error = ""
    if request.method == "POST":
        user = authenticate(
            request,
            username=request.POST.get("email"),
            password=request.POST.get("password"),
        )
        if user:
            login(request, user)
            return redirect("/dashboard")
        error = "邮箱或密码错误 / Invalid credentials"
    return render(request, "login.html", {"error": error})


@require_http_methods(["POST"])
def sign_out(request):
    logout(request)
    return redirect("/login")


@api_errors
@require_http_methods(["POST"])
def signup(request):
    try:
        data = payload(request)
        email = str(data.get("email", "")).strip().lower()
        validate_email(email)
        password = data.get("password")
        if not isinstance(password, str) or not 8 <= len(password) <= 4096:
            raise ValueError("Password must contain 8–4096 characters")
        user = User(email=email, name=str(data.get("name", ""))[:200])
        user.set_password(password)
        user.save()
        return JsonResponse({"user": {"id": user.pk, "email": user.email}}, status=201)
    except IntegrityError:
        return JsonResponse({"error": "Account already exists"}, status=409)
    except ApiError:
        raise
    except (ValueError, ValidationError):
        return JsonResponse({"error": "Invalid registration"}, status=400)


@login_required
def dashboard(request):
    return render(
        request,
        "dashboard.html",
        {
            "projects": Project.objects.filter(userId=request.user).order_by(
                "-updatedAt"
            )
        },
    )


@login_required
def workspace(request, project_id):
    project = get_object_or_404(Project, pk=project_id, userId=request.user)
    runs = (
        ValidationRun.objects.filter(projectId=project)
        .only("id", "status", "currentStage", "engineVersion", "createdAt")
        .order_by("-createdAt")[:10]
    )
    return render(request, "workspace.html", {"project": project, "runs": runs})
