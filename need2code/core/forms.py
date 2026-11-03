from typing import ClassVar

from django import forms
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError

from .models import Project, User


class ProjectForm(forms.ModelForm):
    class Meta:
        model = Project
        fields: ClassVar[list] = [
            "title",
            "ideaDescription",
            "targetUsers",
            "problemStatement",
            "currentAlternatives",
            "expectedSolution",
            "expectedPricing",
            "keyQuestions",
        ]
        widgets: ClassVar[dict] = {
            key: forms.Textarea(attrs={"rows": 3}) for key in fields if key != "title"
        }


class SignupForm(forms.Form):
    email = forms.EmailField()
    name = forms.CharField(required=False, max_length=200)
    password = forms.CharField(
        min_length=8, max_length=4096, widget=forms.PasswordInput
    )
    confirm_password = forms.CharField(widget=forms.PasswordInput)

    def clean_email(self):
        email = self.cleaned_data["email"].strip().lower()
        if User.objects.filter(email=email).exists():
            raise ValidationError("An account already exists for this email.")
        return email

    def clean(self):
        data = super().clean() or {}
        if data.get("password") != data.get("confirm_password"):
            raise ValidationError("Passwords do not match.")
        if data.get("password"):
            validate_password(data["password"])
        return data
