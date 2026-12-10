#include "UI/RERuntimeHUDWidget.h"
#include "Core/REWorldManagerSubsystem.h"
#include "Engine/World.h"
#include "Misc/DefaultValueHelper.h"
#include "Styling/CoreStyle.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Text/STextBlock.h"

UREWorldManagerSubsystem* URERuntimeHUDWidget::GetManager() const
{
    return GetWorld() ? GetWorld()->GetSubsystem<UREWorldManagerSubsystem>() : nullptr;
}

TSharedRef<SWidget> URERuntimeHUDWidget::RebuildWidget()
{
    auto Button = [this](const TCHAR* Label, TFunction<void(UREWorldManagerSubsystem&)> Action)
    {
        return SNew(SButton)
            .Text(FText::FromString(Label))
            .IsEnabled_Lambda([this] { const auto* Manager = GetManager(); return Manager && !Manager->IsBusy(); })
            .OnClicked_Lambda([this, Action = MoveTemp(Action)]
            {
                if (auto* Manager = GetManager()) Action(*Manager);
                return FReply::Handled();
            });
    };
    const auto Prompt = SNew(SEditableTextBox).HintText(FText::FromString(TEXT("Create a pendulum, or edit the selected object")));
    const auto Gravity = SNew(SEditableTextBox).HintText(FText::FromString(TEXT("Vertical gravity (m/s^2)")));
    const auto Filename = SNew(SEditableTextBox).HintText(FText::FromString(TEXT("World name or saved filename")));
    return SNew(SOverlay)
        + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
        [
            SNew(STextBlock).Text(FText::FromString(TEXT("+")))
            .ColorAndOpacity(FSlateColor(FLinearColor(1, 1, 1, 0.7f)))
            .Visibility_Lambda([this] { return bToolsOpen ? EVisibility::Collapsed : EVisibility::HitTestInvisible; })
        ]
        + SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Bottom).Padding(24)
        [
            SNew(SVerticalBox).Visibility(EVisibility::HitTestInvisible)
            + SVerticalBox::Slot().AutoHeight()
            [
                SNew(STextBlock).Text_Lambda([this]
                {
                    const auto* Manager = GetManager();
                    const auto* Entity = Manager ? Manager->GetSelectedEntity() : nullptr;
                    if (Entity) return FText::FromString(Entity->GetDescriptor().Name);
                    return FText::GetEmpty();
                }).Font(FCoreStyle::GetDefaultFontStyle(TEXT("Bold"), 15))
            ]
            + SVerticalBox::Slot().AutoHeight().Padding(0, 4)
            [
                SNew(STextBlock).Text_Lambda([this]
                {
                    const auto* Manager = GetManager();
                    return FText::FromString(Manager ? Manager->GetStatus() : FString());
                }).WrapTextAt(540)
            ]
            + SVerticalBox::Slot().AutoHeight()
            [
                SNew(STextBlock).Text(FText::FromString(TEXT("Tab  Scientific tools     F  Flight     V  Camera")))
            ]
        ]
        + SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top).Padding(20)
        [
            SNew(SBox).WidthOverride(400)
            .Visibility_Lambda([this] { return bToolsOpen ? EVisibility::Visible : EVisibility::Collapsed; })
            [
                SNew(SBorder).BorderBackgroundColor(REPalette::BgSecondary()).Padding(20)
                [
                    SNew(SVerticalBox)
                    + SVerticalBox::Slot().AutoHeight()
                    [
                        SNew(STextBlock).Font(FCoreStyle::GetDefaultFontStyle(TEXT("Bold"), 19))
                        .Text_Lambda([this]
                        {
                            const auto* Manager = GetManager();
                            return FText::FromString(Manager && !Manager->GetWorldName().IsEmpty()
                                ? Manager->GetWorldName() : TEXT("Scientific tools"));
                        }).WrapTextAt(360)
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 8)
                    [
                        SNew(STextBlock).Text_Lambda([this]
                        {
                            const auto* Manager = GetManager();
                            return Manager ? FText::FromString(FString::Printf(TEXT("g vertical %.3f m/s^2     Playback %.2f s"),
                                Manager->GetVerticalGravity(), Manager->GetPlaybackTime())) : FText::GetEmpty();
                        })
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 2)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().FillWidth(1)[Gravity]
                        + SHorizontalBox::Slot().AutoWidth().Padding(6, 0, 0, 0)
                        [Button(TEXT("Apply"), [Gravity](auto& M)
                        {
                            double Value;
                            if (FDefaultValueHelper::ParseDouble(Gravity->GetText().ToString(), Value) && FMath::IsFinite(Value))
                            {
                                Gravity->SetError(FText::GetEmpty());
                                M.SetVerticalGravity(Value);
                            }
                            else Gravity->SetError(FText::FromString(TEXT("Enter a finite number")));
                        })]
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 8)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().AutoWidth()[Button(TEXT("Run mechanics"), [](auto& M) { M.RunMechanics(); })]
                        + SHorizontalBox::Slot().AutoWidth().Padding(4, 0)[Button(TEXT("Play / pause"), [](auto& M) { M.TogglePause(); })]
                        + SHorizontalBox::Slot().AutoWidth().Padding(4, 0)[Button(TEXT("Step"), [](auto& M) { M.StepOnce(); })]
                        + SHorizontalBox::Slot().AutoWidth()[Button(TEXT("Vectors"), [](auto& M) { M.ToggleOverlays(); })]
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 6)
                    [
                        SNew(STextBlock).WrapTextAt(360.0f).Text_Lambda([this]
                        {
                            const auto* Manager = GetManager();
                            const auto* Actor = Manager ? Manager->GetSelectedEntity() : nullptr;
                            if (!Actor) return FText::FromString(TEXT("Select apparatus in the world to inspect it."));
                            const auto& Entity = Actor->GetDescriptor();
                            const FVector P = RECoords::UnrealCmToMetersYUp(Actor->GetActorLocation());
                            const FString Mass = Entity.MassKg.bHasValue ? FString::Printf(TEXT("%.4g kg"), Entity.MassKg.Value) : TEXT("Unknown");
                            FString Details = FString::Printf(TEXT("%s\nPosition (%.3f, %.3f, %.3f) m, Y up\nMass %s"),
                                *Entity.Name, P.X, P.Y, P.Z, *Mass);
                            if (Actor->HasSimulationSample())
                                Details += FString::Printf(TEXT("\nSimulated speed %.3f m/s  |  acceleration %.3f m/s^2\nNet force %.3f N  |  translational model F = ma"),
                                    Actor->GetScientificSpeedMps(), Actor->GetScientificAccelerationMps2(), Actor->GetScientificForceN());
                            return FText::FromString(Details);
                        })
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 2)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().FillWidth(1)[Prompt]
                        + SHorizontalBox::Slot().AutoWidth().Padding(6, 0, 0, 0)
                        [Button(TEXT("Run"), [Prompt](auto& M) { M.SubmitPrompt(Prompt->GetText().ToString()); })]
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 3)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().FillWidth(1)[Filename]
                        + SHorizontalBox::Slot().AutoWidth().Padding(6, 0, 0, 0)
                        [Button(TEXT("Save"), [Filename](auto& M) { M.SaveWorld(Filename->GetText().ToString()); })]
                        + SHorizontalBox::Slot().AutoWidth().Padding(4, 0, 0, 0)
                        [Button(TEXT("Open"), [Filename](auto& M) { M.LoadWorld(Filename->GetText().ToString()); })]
                    ]
                    + SVerticalBox::Slot().AutoHeight().Padding(0, 4)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().AutoWidth()[Button(TEXT("Undo"), [](auto& M) { M.RequestUndo(); })]
                        + SHorizontalBox::Slot().AutoWidth().Padding(4, 0)[Button(TEXT("Redo"), [](auto& M) { M.RequestRedo(); })]
                    ]
                ]
            ]
        ];
}
